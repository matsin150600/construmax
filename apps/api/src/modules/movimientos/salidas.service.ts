import type { Pool } from 'pg';
import type { MovimientoResultado, UsuarioSesion } from '@construmax/domain';
import { enTransaccion } from '../../db/pool';
import { q, type Db } from '../../db/query';
import { errores, esHttpError } from '../../lib/errors';
import { aTresDecimales, dec, fmt } from '../../lib/numeros';
import { registrarEvento, registrarEventoAislado } from '../auditoria/auditoria.repo';
import { evaluarAlertasStock } from '../inventario/alertas.helpers';
import { obtenerUbicacionPrincipal } from '../inventario/ubicaciones.repo';
import { guardarResultadoMovimiento, obtenerMovimientoResultado } from './movimientos.repo';
import type { SalidaDto } from '../recepciones/recepciones.schemas';

interface FilaExistente {
  tipo: string;
  sku: string;
  id_ubicacion: number;
  cantidad: string;
}

async function resolverIdempotencia(
  client: Db,
  dto: SalidaDto,
  cantidad: ReturnType<typeof dec>,
): Promise<{ resultado: MovimientoResultado; idUbicacion: number } | null> {
  const existente = await q<FilaExistente>(
    client,
    `SELECT tipo, sku, id_ubicacion, cantidad FROM movimientos_kardex WHERE id_mov = $1`,
    [dto.idMov],
  );
  const movimiento = existente.rows[0];
  if (!movimiento) return null;

  const mismaOperacion =
    movimiento.tipo === 'SALIDA' &&
    movimiento.sku === dto.sku &&
    dec(movimiento.cantidad).abs().equals(cantidad);

  if (!mismaOperacion) {
    throw errores.conflicto(
      'ID_MOVIMIENTO_CONFLICTO',
      `El identificador ${dto.idMov} ya fue utilizado por otra operación. Use un identificador distinto.`,
      { idMov: dto.idMov },
    );
  }
  const resultado = await obtenerMovimientoResultado(client, dto.idMov, { replay: true });
  if (!resultado) throw new Error('No se pudo recuperar la salida existente.');
  return { resultado, idUbicacion: Number(movimiento.id_ubicacion) };
}

/**
 * Registra una salida por despacho. Solo puede descontar unidades disponibles
 * para venta (saldo lógico − unidades en revisión física). Tras actualizar el
 * saldo evalúa la activación de la alerta de stock bajo.
 */
export async function registrarSalida(
  pool: Pool,
  dto: SalidaDto,
  actor: UsuarioSesion,
): Promise<MovimientoResultado> {
  const idMov = dto.idMov;
  const cantidad = dec(dto.cantidad).toDecimalPlaces(3);
  if (cantidad.lessThanOrEqualTo(0)) {
    throw errores.inprocesable('CANTIDAD_INVALIDA', 'La cantidad debe ser mayor que cero.');
  }

  try {
    const salida = await enTransaccion(pool, async (client) => {
      const replayPrevio = await resolverIdempotencia(client, dto, cantidad);
      if (replayPrevio) return { resultado: replayPrevio.resultado, replay: true };

      const ubicacion = await obtenerUbicacionPrincipal(client);

      // Bloquear el saldo del producto en la ubicación.
      const saldoRes = await q<{
        saldo_logico: string;
        en_revision: string;
        disponible_venta: string;
      }>(
        client,
        `SELECT saldo_logico, en_revision, disponible_venta
         FROM saldos_inventario
         WHERE sku = $1 AND id_ubicacion = $2
         FOR UPDATE`,
        [dto.sku, ubicacion.id],
      );
      const saldo = saldoRes.rows[0];

      // Revalidar idempotencia tras el bloqueo (reintentos concurrentes).
      if (saldo) {
        const replayConcurrente = await resolverIdempotencia(client, dto, cantidad);
        if (replayConcurrente) return { resultado: replayConcurrente.resultado, replay: true };
      }

      const producto = await q<{ sku: string }>(
        client,
        `SELECT sku FROM productos WHERE sku = $1 AND activo`,
        [dto.sku],
      );
      if (!producto.rows[0]) {
        throw errores.noEncontrado('PRODUCTO_NO_ENCONTRADO', `No se encontró el producto ${dto.sku}.`);
      }

      const disponible = saldo ? dec(saldo.disponible_venta) : dec(0);
      if (!saldo || cantidad.greaterThan(disponible)) {
        throw errores.inprocesable(
          'STOCK_INSUFICIENTE',
          `No hay existencias disponibles para venta suficientes: se solicitó ${fmt(cantidad)} u. y el disponible es ${fmt(disponible)} u.`,
          { sku: dto.sku, cantidadSolicitada: cantidad.toNumber(), disponibleVenta: disponible.toNumber() },
        );
      }

      const logicoAnterior = dec(saldo.saldo_logico);
      const logicoPosterior = logicoAnterior.minus(cantidad);
      const enRevision = dec(saldo.en_revision);
      const disponibleVenta = logicoPosterior.minus(enRevision).toNumber();

      await q(
        client,
        `UPDATE saldos_inventario
         SET saldo_logico = $1::numeric, actualizado_en = now()
         WHERE sku = $2 AND id_ubicacion = $3`,
        [aTresDecimales(logicoPosterior), dto.sku, ubicacion.id],
      );

      const motivo = dto.motivo?.trim() ? dto.motivo.trim() : 'Salida por despacho';
      await q(
        client,
        `INSERT INTO movimientos_kardex
           (id_mov, tipo, sku, id_ubicacion, cantidad, saldo_anterior, saldo_posterior,
            motivo, registrado_por, registrado_en)
         VALUES ($1, 'SALIDA', $2, $3, $4::numeric, $5::numeric, $6::numeric, $7, $8, now())`,
        [
          idMov,
          dto.sku,
          ubicacion.id,
          cantidad.negated().toFixed(3),
          logicoAnterior.toFixed(3),
          logicoPosterior.toFixed(3),
          motivo.slice(0, 300),
          actor.id,
        ],
      );

      // Evaluar alertas DESPUÉS de actualizar el saldo.
      const parametrosRes = await q<{ umbral_critico: string | null }>(
        client,
        `SELECT umbral_critico FROM parametros_reposicion WHERE sku = $1 AND id_ubicacion = $2`,
        [dto.sku, ubicacion.id],
      );
      const umbralFila = parametrosRes.rows[0]?.umbral_critico;
      const umbral = umbralFila === null || umbralFila === undefined ? null : Number(umbralFila);
      const alertas = await evaluarAlertasStock(client, {
        sku: dto.sku,
        idUbicacion: ubicacion.id,
        disponibleVenta,
        umbral,
        idMov,
        actor,
      });

      await registrarEvento(client, {
        tipo: 'SALIDA_REGISTRADA',
        entidad: 'MOVIMIENTO',
        entidadId: idMov,
        actor,
        resumen: `Salida ${idMov} registrada: ${fmt(cantidad)} u. de ${dto.sku} (saldo ${fmt(logicoAnterior)} → ${fmt(logicoPosterior)}${alertas.activadas > 0 ? '; alerta de stock bajo activada' : ''}).`,
        idMov,
        detalle: {
          sku: dto.sku,
          cantidad: cantidad.toNumber(),
          saldoAnterior: logicoAnterior.toNumber(),
          saldoPosterior: logicoPosterior.toNumber(),
          motivo,
          alertasActivadas: alertas.activadas,
          alertasResueltas: alertas.resueltas,
        },
      });

      const resultado = await obtenerMovimientoResultado(client, idMov);
      if (!resultado) throw new Error('No se pudo recuperar la salida recién registrada.');
      await guardarResultadoMovimiento(client, idMov, resultado);
      return { resultado, replay: false };
    });

    if (salida.replay) {
      await registrarEventoAislado(pool, {
        tipo: 'SALIDA_REPLAY',
        entidad: 'MOVIMIENTO',
        entidadId: idMov,
        actor,
        resumen: `Reintento de salida ${idMov}: ya estaba registrada; se devolvió el resultado sin descontar stock nuevamente.`,
        idMov,
        detalle: { sku: dto.sku, cantidad: dto.cantidad },
      });
    }
    return salida.resultado;
  } catch (error) {
    if (esHttpError(error)) {
      await registrarEventoAislado(pool, {
        tipo: 'SALIDA_RECHAZADA',
        entidad: 'PRODUCTO',
        entidadId: dto.sku,
        actor,
        resultado: 'RECHAZADO',
        codigoError: error.codigo,
        resumen: `Salida ${idMov} rechazada: ${error.message}`,
        idMov,
        detalle: { sku: dto.sku, cantidad: dto.cantidad, codigo: error.codigo, motivo: error.message },
      });
    }
    throw error;
  }
}
