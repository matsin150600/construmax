import type { Pool } from 'pg';
import type { EstadoOrdenCompra, MovimientoResultado, UsuarioSesion } from '@construmax/domain';
import { enTransaccion } from '../../db/pool';
import { q, type Db } from '../../db/query';
import { errores, esHttpError } from '../../lib/errors';
import { aTresDecimales, dec, fmt } from '../../lib/numeros';
import { registrarEvento, registrarEventoAislado } from '../auditoria/auditoria.repo';
import { evaluarAlertasStock } from '../inventario/alertas.helpers';
import { guardarResultadoMovimiento, obtenerMovimientoResultado } from '../movimientos/movimientos.repo';
import type { RecepcionDto } from './recepciones.schemas';

const TRANSICIONES_PERMITIDAS: Record<EstadoOrdenCompra, EstadoOrdenCompra[]> = {
  EMITIDA: ['PARCIAL', 'CERRADA'],
  PARCIAL: ['PARCIAL', 'CERRADA'],
  CERRADA: [],
};

interface FilaExistente {
  id_mov: string;
  tipo: string;
  id_oc: string | null;
  num_linea: number | null;
  cantidad: string;
}

/**
 * Comprueba si ya existe un movimiento con el mismo identificador.
 * · Misma operación (recepción, OC, línea y cantidad) → resultado original (replay).
 * · Cualquier otra combinación → 409 ID_MOVIMIENTO_CONFLICTO.
 */
async function resolverIdempotencia(
  client: Db,
  dto: RecepcionDto,
  cantidad: ReturnType<typeof dec>,
): Promise<MovimientoResultado | null> {
  const existente = await q<FilaExistente>(
    client,
    `SELECT id_mov, tipo, id_oc, num_linea, cantidad FROM movimientos_kardex WHERE id_mov = $1`,
    [dto.idMov],
  );
  const movimiento = existente.rows[0];
  if (!movimiento) return null;

  const mismaOperacion =
    movimiento.tipo === 'RECEPCION' &&
    movimiento.id_oc === dto.idOc &&
    Number(movimiento.num_linea) === dto.numLinea &&
    dec(movimiento.cantidad).equals(cantidad);

  if (!mismaOperacion) {
    throw errores.conflicto(
      'ID_MOVIMIENTO_CONFLICTO',
      `El identificador ${dto.idMov} ya fue utilizado por otra operación. Use un identificador distinto.`,
      { idMov: dto.idMov },
    );
  }
  return obtenerMovimientoResultado(client, dto.idMov, { replay: true });
}

/**
 * Confirma una recepción parcial o total de una línea de orden de compra.
 *
 * Garantías (todo dentro de una única transacción ACID):
 *  1. Bloqueo de fila de la cabecera de OC, de la línea y del saldo afectado
 *     (SELECT ... FOR UPDATE) en ese orden para evitar interbloqueos.
 *  2. Idempotencia por `idMov` (PK del kardex): un reintento devuelve el
 *     resultado original sin volver a sumar stock.
 *  3. Validación acumulada: 0 < cantidad <= pendiente de la línea.
 *  4. Se actualizan saldo y pendiente de línea ANTES de resolver alertas.
 *  5. Transición controlada de la orden: EMITIDA → PARCIAL → CERRADA.
 *  6. Inserción append-only en el kardex con el costo histórico de la línea.
 */
export async function confirmarRecepcion(
  pool: Pool,
  dto: RecepcionDto,
  actor: UsuarioSesion,
): Promise<MovimientoResultado> {
  const idMov = dto.idMov;
  const cantidad = dec(dto.cantidad).toDecimalPlaces(3);

  if (cantidad.lessThanOrEqualTo(0)) {
    throw errores.inprocesable('CANTIDAD_INVALIDA', 'La cantidad debe ser mayor que cero.');
  }

  try {
    const salida = await enTransaccion(pool, async (client) => {
      // 1. Camino rápido de idempotencia (reintentos secuenciales).
      const replayPrevio = await resolverIdempotencia(client, dto, cantidad);
      if (replayPrevio) return { resultado: replayPrevio, replay: true };

      // 2. Bloquear la cabecera de la orden de compra (serializa recepciones de la OC).
      const ocRes = await q<{ id_oc: string; id_ubicacion: number; estado: EstadoOrdenCompra }>(
        client,
        `SELECT id_oc, id_ubicacion, estado FROM ordenes_compra WHERE id_oc = $1 FOR UPDATE`,
        [dto.idOc],
      );
      const oc = ocRes.rows[0];
      if (!oc) {
        throw errores.noEncontrado('ORDEN_NO_ENCONTRADA', `No se encontró la orden de compra ${dto.idOc}.`);
      }

      // Revalidar idempotencia tras obtener el bloqueo: dos reintentos simultáneos
      // con el mismo identificador se serializan aquí y solo uno inserta.
      const replayConcurrente = await resolverIdempotencia(client, dto, cantidad);
      if (replayConcurrente) return { resultado: replayConcurrente, replay: true };

      if (oc.estado === 'CERRADA') {
        throw errores.inprocesable(
          'ORDEN_CERRADA',
          `La orden de compra ${dto.idOc} ya fue recibida en su totalidad y está cerrada.`,
        );
      }

      // 3. Bloquear la línea de orden de compra.
      const lineaRes = await q<{
        num_linea: number;
        sku: string;
        cantidad_ordenada: string;
        cantidad_recibida: string;
        cantidad_pendiente: string;
        precio_unitario: string;
      }>(
        client,
        `SELECT num_linea, sku, cantidad_ordenada, cantidad_recibida, cantidad_pendiente, precio_unitario
         FROM lineas_orden_compra
         WHERE id_oc = $1 AND num_linea = $2
         FOR UPDATE`,
        [dto.idOc, dto.numLinea],
      );
      const linea = lineaRes.rows[0];
      if (!linea) {
        throw errores.noEncontrado(
          'LINEA_NO_ENCONTRADA',
          `La orden de compra ${dto.idOc} no tiene la línea ${dto.numLinea}.`,
        );
      }
      const pendiente = dec(linea.cantidad_pendiente);
      if (cantidad.greaterThan(pendiente)) {
        throw errores.inprocesable(
          'CANTIDAD_EXCEDE_PENDIENTE',
          `La cantidad recibida (${fmt(cantidad)} u.) supera el saldo pendiente de la línea (${fmt(pendiente)} u.).`,
          {
            idOc: dto.idOc,
            numLinea: dto.numLinea,
            cantidadSolicitada: cantidad.toNumber(),
            cantidadPendiente: pendiente.toNumber(),
          },
        );
      }

      // 4. Bloquear el saldo afectado (se crea en cero si es la primera recepción).
      await q(
        client,
        `INSERT INTO saldos_inventario (sku, id_ubicacion, saldo_logico)
         VALUES ($1, $2, 0)
         ON CONFLICT (sku, id_ubicacion) DO NOTHING`,
        [linea.sku, oc.id_ubicacion],
      );
      const saldoRes = await q<{ saldo_logico: string; en_revision: string }>(
        client,
        `SELECT saldo_logico, en_revision
         FROM saldos_inventario
         WHERE sku = $1 AND id_ubicacion = $2
         FOR UPDATE`,
        [linea.sku, oc.id_ubicacion],
      );
      const saldo = saldoRes.rows[0];
      if (!saldo) throw new Error('No se pudo bloquear el saldo de inventario.');

      const saldoAnterior = dec(saldo.saldo_logico);
      const saldoPosterior = saldoAnterior.plus(cantidad);
      const enRevision = dec(saldo.en_revision);
      const disponibleVenta = saldoPosterior.minus(enRevision).toNumber();

      // 5. Actualizar saldo lógico.
      await q(
        client,
        `UPDATE saldos_inventario
         SET saldo_logico = $1::numeric, actualizado_en = now()
         WHERE sku = $2 AND id_ubicacion = $3`,
        [aTresDecimales(saldoPosterior), linea.sku, oc.id_ubicacion],
      );

      // 6. Actualizar cantidad recibida de la línea (el pendiente es generado).
      const lineaAct = await q<{ cantidad_recibida: string; cantidad_pendiente: string }>(
        client,
        `UPDATE lineas_orden_compra
         SET cantidad_recibida = cantidad_recibida + $1::numeric
         WHERE id_oc = $2 AND num_linea = $3
         RETURNING cantidad_recibida, cantidad_pendiente`,
        [aTresDecimales(cantidad), dto.idOc, dto.numLinea],
      );
      const lineaActualizada = lineaAct.rows[0];
      if (!lineaActualizada) throw new Error('No se pudo actualizar la línea de orden de compra.');

      // 7. Transición controlada del estado de la orden.
      const estadoRes = await q<{ abiertas: string; pendiente_total: string }>(
        client,
        `SELECT COUNT(*) FILTER (WHERE cantidad_pendiente > 0) AS abiertas,
                COALESCE(SUM(cantidad_pendiente), 0) AS pendiente_total
         FROM lineas_orden_compra
         WHERE id_oc = $1`,
        [dto.idOc],
      );
      const lineasAbiertas = Number(estadoRes.rows[0]?.abiertas ?? '0');
      const nuevoEstado: EstadoOrdenCompra = lineasAbiertas === 0 ? 'CERRADA' : 'PARCIAL';
      if (!TRANSICIONES_PERMITIDAS[oc.estado].includes(nuevoEstado)) {
        throw errores.conflicto(
          'TRANSICION_INVALIDA',
          `No es posible pasar la orden de ${oc.estado} a ${nuevoEstado}.`,
        );
      }
      await q(
        client,
        `UPDATE ordenes_compra SET estado = $1, actualizada_en = now() WHERE id_oc = $2`,
        [nuevoEstado, dto.idOc],
      );

      // 8. Registrar el movimiento en el kardex (precio histórico de la línea).
      const motivo = dto.observacion?.trim()
        ? `Recepción de compra · ${dto.observacion.trim()}`
        : 'Recepción de compra';
      await q(
        client,
        `INSERT INTO movimientos_kardex
           (id_mov, tipo, id_oc, num_linea, sku, id_ubicacion, cantidad, saldo_anterior,
            saldo_posterior, costo_unitario, motivo, registrado_por, registrado_en)
         VALUES ($1, 'RECEPCION', $2, $3, $4, $5, $6::numeric, $7::numeric, $8::numeric, $9::numeric, $10, $11, now())`,
        [
          idMov,
          dto.idOc,
          dto.numLinea,
          linea.sku,
          oc.id_ubicacion,
          cantidad.toFixed(3),
          saldoAnterior.toFixed(3),
          saldoPosterior.toFixed(3),
          aTresDecimales(linea.precio_unitario),
          motivo.slice(0, 300),
          actor.id,
        ],
      );

      // 9. Recién ahora (saldo y pendiente ya actualizados) se resuelven las
      //    alertas de stock bajo que correspondan.
      const parametrosRes = await q<{ umbral_critico: string | null }>(
        client,
        `SELECT umbral_critico FROM parametros_reposicion WHERE sku = $1 AND id_ubicacion = $2`,
        [linea.sku, oc.id_ubicacion],
      );
      const umbralFila = parametrosRes.rows[0]?.umbral_critico;
      const umbral = umbralFila === null || umbralFila === undefined ? null : Number(umbralFila);
      const alertas = await evaluarAlertasStock(client, {
        sku: linea.sku,
        idUbicacion: oc.id_ubicacion,
        disponibleVenta,
        umbral,
        idMov,
        actor,
      });

      // 10. Auditoría dentro de la misma transacción.
      const pendienteRestante = dec(lineaActualizada.cantidad_pendiente);
      await registrarEvento(client, {
        tipo: 'RECEPCION_CONFIRMADA',
        entidad: 'MOVIMIENTO',
        entidadId: idMov,
        actor,
        resumen: `Recepción ${idMov} confirmada: ${fmt(cantidad)} u. de ${linea.sku} en ${dto.idOc} línea ${dto.numLinea} (saldo ${fmt(saldoAnterior)} → ${fmt(saldoPosterior)}; orden ${nuevoEstado.toLowerCase()}).`,
        idMov,
        detalle: {
          idOc: dto.idOc,
          numLinea: dto.numLinea,
          sku: linea.sku,
          cantidad: cantidad.toNumber(),
          saldoAnterior: saldoAnterior.toNumber(),
          saldoPosterior: saldoPosterior.toNumber(),
          costoUnitario: Number(linea.precio_unitario),
          estadoOrdenCompra: nuevoEstado,
          pendienteLinea: pendienteRestante.toNumber(),
          alertasResueltas: alertas.resueltas,
          alertasActivadas: alertas.activadas,
          observacion: dto.observacion ?? null,
        },
      });

      const resultado = await obtenerMovimientoResultado(client, idMov);
      if (!resultado) throw new Error('No se pudo recuperar el movimiento recién registrado.');
      await guardarResultadoMovimiento(client, idMov, resultado);
      return { resultado, replay: false };
    });

    if (salida.replay) {
      await registrarEventoAislado(pool, {
        tipo: 'RECEPCION_REPLAY',
        entidad: 'MOVIMIENTO',
        entidadId: idMov,
        actor,
        resumen: `Reintento de recepción ${idMov}: ya estaba registrada; se devolvió el resultado sin duplicar el ingreso.`,
        idMov,
        detalle: { idOc: dto.idOc, numLinea: dto.numLinea, cantidad: dto.cantidad },
      });
    }
    return salida.resultado;
  } catch (error) {
    if (esHttpError(error)) {
      await registrarEventoAislado(pool, {
        tipo: 'RECEPCION_RECHAZADA',
        entidad: 'ORDEN_COMPRA',
        entidadId: dto.idOc,
        actor,
        resultado: 'RECHAZADO',
        codigoError: error.codigo,
        resumen: `Recepción ${idMov} rechazada: ${error.message}`,
        idMov,
        detalle: {
          idOc: dto.idOc,
          numLinea: dto.numLinea,
          cantidad: dto.cantidad,
          codigo: error.codigo,
          motivo: error.message,
        },
      });
    }
    throw error;
  }
}
