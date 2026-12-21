import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { z } from 'zod';
import type {
  DecisionDiscrepancia,
  Discrepancia,
  EstadoDiscrepancia,
  UsuarioSesion,
} from '@construmax/domain';
import { enTransaccion } from '../../db/pool';
import { q, type Db } from '../../db/query';
import { errores, esHttpError } from '../../lib/errors';
import { aNumero, aTresDecimales, dec, fmt } from '../../lib/numeros';
import { cantidadNoNegativa } from '../../lib/validation';
import { registrarEvento, registrarEventoAislado } from '../auditoria/auditoria.repo';
import { evaluarAlertasStock } from './alertas.helpers';
import { guardarResultadoMovimiento, obtenerMovimientoResultado } from '../movimientos/movimientos.repo';
import { obtenerUbicacionPrincipal } from './ubicaciones.repo';

export const conteoSchema = z.object({
  sku: z
    .string({ error: 'Debe indicar el producto.' })
    .trim()
    .transform((v) => v.toUpperCase())
    .refine((v) => /^[A-Z0-9][A-Z0-9-]{1,31}$/.test(v), 'El código de producto no es válido.'),
  cantidadFisica: cantidadNoNegativa,
  observacion: z.string().trim().max(300, 'La observación admite como máximo 300 caracteres.').optional(),
});
export type ConteoDto = z.infer<typeof conteoSchema>;

export const resolucionSchema = z.object({
  decision: z.enum(['AJUSTAR', 'MANTENER'], {
    error: 'La decisión debe ser AJUSTAR o MANTENER.',
  }),
  observacion: z
    .string({ error: 'Debe indicar una observación de resolución.' })
    .trim()
    .min(5, 'La observación debe tener al menos 5 caracteres.')
    .max(500, 'La observación admite como máximo 500 caracteres.'),
});
export type ResolucionDto = z.infer<typeof resolucionSchema>;

interface FilaDiscrepancia {
  id_discrepancia: string;
  sku: string;
  producto: string;
  unidad: string;
  ubicacion: string;
  cantidad_logica: string;
  cantidad_fisica: string;
  diferencia: string;
  cantidad_en_revision: string;
  estado: EstadoDiscrepancia;
  motivo: string | null;
  detectada_por: string;
  detectada_en: Date;
  resuelta_por: string | null;
  resuelta_en: Date | null;
  decision: DecisionDiscrepancia | null;
  observacion_resolucion: string | null;
  id_mov_ajuste: string | null;
  saldo_logico_actual: string;
  disponible_venta_actual: string;
  en_revision_actual: string;
}

const SQL_DISCREPANCIA = `
  SELECT d.id_discrepancia, d.sku, p.nombre AS producto, um.codigo AS unidad, ub.nombre AS ubicacion,
         d.cantidad_logica, d.cantidad_fisica, d.diferencia, d.cantidad_en_revision, d.estado, d.motivo,
         ud.nombre AS detectada_por, d.detectada_en,
         ur.nombre AS resuelta_por, d.resuelta_en, d.decision, d.observacion_resolucion, d.id_mov_ajuste,
         COALESCE(s.saldo_logico, 0) AS saldo_logico_actual,
         COALESCE(s.disponible_venta, 0) AS disponible_venta_actual,
         COALESCE(s.en_revision, 0) AS en_revision_actual
  FROM discrepancias d
  JOIN productos p ON p.sku = d.sku
  JOIN unidades_medida um ON um.id_unidad = p.id_unidad
  JOIN ubicaciones ub ON ub.id_ubicacion = d.id_ubicacion
  JOIN usuarios ud ON ud.id_usuario = d.detectada_por
  LEFT JOIN usuarios ur ON ur.id_usuario = d.resuelta_por
  LEFT JOIN saldos_inventario s ON s.sku = d.sku AND s.id_ubicacion = d.id_ubicacion
`;

function mapDiscrepancia(f: FilaDiscrepancia): Discrepancia {
  return {
    id: Number(f.id_discrepancia),
    sku: f.sku,
    producto: f.producto,
    unidad: f.unidad,
    ubicacion: f.ubicacion,
    cantidadLogica: aNumero(f.cantidad_logica),
    cantidadFisica: aNumero(f.cantidad_fisica),
    diferencia: aNumero(f.diferencia),
    cantidadEnRevision: aNumero(f.cantidad_en_revision),
    estado: f.estado,
    motivo: f.motivo,
    detectadaPor: f.detectada_por,
    detectadaEn: new Date(f.detectada_en).toISOString(),
    resueltaPor: f.resuelta_por,
    resueltaEn: f.resuelta_en ? new Date(f.resuelta_en).toISOString() : null,
    decision: f.decision,
    observacionResolucion: f.observacion_resolucion,
    idMovAjuste: f.id_mov_ajuste,
    saldoLogicoActual: aNumero(f.saldo_logico_actual),
    disponibleVentaActual: aNumero(f.disponible_venta_actual),
    enRevisionActual: aNumero(f.en_revision_actual),
  };
}

async function obtenerDiscrepancia(db: Db, id: number): Promise<Discrepancia | null> {
  const { rows } = await q<FilaDiscrepancia>(db, `${SQL_DISCREPANCIA} WHERE d.id_discrepancia = $1`, [id]);
  const fila = rows[0];
  return fila ? mapDiscrepancia(fila) : null;
}

/** Listado completo de revisiones físicas (abiertas y resueltas). Solo ADMIN. */
export async function listarDiscrepancias(pool: Pool): Promise<Discrepancia[]> {
  const { rows } = await q<FilaDiscrepancia>(
    pool,
    `${SQL_DISCREPANCIA}
     ORDER BY CASE d.estado WHEN 'EN_REVISION' THEN 0 ELSE 1 END, d.detectada_en DESC, d.id_discrepancia DESC
     LIMIT 200`,
  );
  return rows.map(mapDiscrepancia);
}

/**
 * Registra un conteo físico. Si difiere del saldo del sistema abre una
 * revisión: los faltantes bloquean unidades (`en_revision`) reduciendo el
 * disponible para venta; los sobrantes no bloquean unidades.
 */
export async function registrarConteo(
  pool: Pool,
  dto: ConteoDto,
  actor: UsuarioSesion,
): Promise<Discrepancia> {
  const fisica = dec(dto.cantidadFisica).toDecimalPlaces(3);
  try {
    return await enTransaccion(pool, async (client) => {
      const ubicacion = await obtenerUbicacionPrincipal(client);
      const producto = await q<{ sku: string }>(
        client,
        `SELECT sku FROM productos WHERE sku = $1 AND activo`,
        [dto.sku],
      );
      if (!producto.rows[0]) {
        throw errores.noEncontrado('PRODUCTO_NO_ENCONTRADO', `No se encontró el producto ${dto.sku}.`);
      }

      const saldoRes = await q<{ saldo_logico: string; en_revision: string }>(
        client,
        `SELECT saldo_logico, en_revision
         FROM saldos_inventario
         WHERE sku = $1 AND id_ubicacion = $2
         FOR UPDATE`,
        [dto.sku, ubicacion.id],
      );
      const saldo = saldoRes.rows[0];
      if (!saldo) {
        throw errores.inprocesable(
          'SIN_EXISTENCIAS',
          'El producto no tiene existencias registradas en la ubicación; no es posible registrar un conteo.',
        );
      }

      const abierta = await q<{ id_discrepancia: string }>(
        client,
        `SELECT id_discrepancia FROM discrepancias
         WHERE sku = $1 AND id_ubicacion = $2 AND estado = 'EN_REVISION'`,
        [dto.sku, ubicacion.id],
      );
      if (abierta.rows[0]) {
        throw errores.conflicto(
          'REVISION_ABIERTA',
          `Ya existe una revisión física abierta para ${dto.sku}. Resuélvala antes de registrar un nuevo conteo.`,
          { idDiscrepancia: Number(abierta.rows[0].id_discrepancia) },
        );
      }

      const logica = dec(saldo.saldo_logico);
      const diferencia = fisica.minus(logica);
      if (diferencia.isZero()) {
        throw errores.inprocesable(
          'SIN_DIFERENCIA',
          'El conteo físico coincide con el saldo del sistema; no hay diferencia que registrar.',
          { sku: dto.sku, saldoLogico: logica.toNumber(), cantidadFisica: fisica.toNumber() },
        );
      }

      const bloqueo = diferencia.isNegative() ? diferencia.abs() : dec(0);
      const enRevisionActual = dec(saldo.en_revision);
      if (bloqueo.greaterThan(0) && enRevisionActual.plus(bloqueo).greaterThan(logica)) {
        throw errores.inprocesable(
          'REVISION_INVALIDA',
          'Las unidades en revisión superarían el saldo lógico del producto.',
        );
      }

      const insertada = await q<{ id_discrepancia: string }>(
        client,
        `INSERT INTO discrepancias
           (sku, id_ubicacion, cantidad_logica, cantidad_fisica, cantidad_en_revision, motivo, detectada_por)
         VALUES ($1, $2, $3::numeric, $4::numeric, $5::numeric, $6, $7)
         RETURNING id_discrepancia`,
        [
          dto.sku,
          ubicacion.id,
          logica.toFixed(3),
          fisica.toFixed(3),
          bloqueo.toFixed(3),
          dto.observacion?.trim() || (diferencia.isNegative() ? 'Faltante detectado en conteo físico' : 'Sobrante detectado en conteo físico'),
          actor.id,
        ],
      );
      const idDiscrepancia = Number(insertada.rows[0]!.id_discrepancia);

      if (bloqueo.greaterThan(0)) {
        await q(
          client,
          `UPDATE saldos_inventario
           SET en_revision = en_revision + $1::numeric, actualizado_en = now()
           WHERE sku = $2 AND id_ubicacion = $3`,
          [aTresDecimales(bloqueo), dto.sku, ubicacion.id],
        );
      }

      const resumen = diferencia.isNegative()
        ? `Conteo físico de ${dto.sku} con faltante de ${fmt(bloqueo)} u.: saldo ${fmt(logica)} u., conteo ${fmt(fisica)} u., ${fmt(bloqueo)} u. en revisión.`
        : `Conteo físico de ${dto.sku} con sobrante de ${fmt(diferencia)} u.: saldo ${fmt(logica)} u., conteo ${fmt(fisica)} u.`;
      await registrarEvento(client, {
        tipo: 'DISCREPANCIA_REGISTRADA',
        entidad: 'DISCREPANCIA',
        entidadId: String(idDiscrepancia),
        actor,
        resumen,
        detalle: {
          idDiscrepancia,
          sku: dto.sku,
          cantidadLogica: logica.toNumber(),
          cantidadFisica: fisica.toNumber(),
          diferencia: diferencia.toNumber(),
          cantidadEnRevision: bloqueo.toNumber(),
          motivo: dto.observacion ?? null,
        },
      });

      const creada = await obtenerDiscrepancia(client, idDiscrepancia);
      if (!creada) throw new Error('No se pudo recuperar la revisión recién creada.');
      return creada;
    });
  } catch (error) {
    if (esHttpError(error)) {
      await registrarEventoAislado(pool, {
        tipo: 'DISCREPANCIA_RECHAZADA',
        entidad: 'PRODUCTO',
        entidadId: dto.sku,
        actor,
        resultado: 'RECHAZADO',
        codigoError: error.codigo,
        resumen: `Conteo físico de ${dto.sku} rechazado: ${error.message}`,
        detalle: { sku: dto.sku, cantidadFisica: dto.cantidadFisica, codigo: error.codigo, motivo: error.message },
      });
    }
    throw error;
  }
}

/**
 * Resuelve una revisión física (solo Supervisor de Administración).
 *
 *  · AJUSTAR: registra un movimiento de ajuste en el kardex por la diferencia
 *    detectada, actualiza el saldo lógico y libera las unidades en revisión.
 *  · MANTENER: libera las unidades en revisión sin modificar el saldo lógico
 *    (por ejemplo, si el conteo fue erróneo).
 *
 * El ajuste se aplica sobre el saldo lógico vigente al momento de resolver,
 * preservando cualquier recepción o salida ocurrida mientras la revisión
 * estaba abierta; nunca se reescribe el kardex.
 */
export async function resolverDiscrepancia(
  pool: Pool,
  idDiscrepancia: number,
  dto: ResolucionDto,
  actor: UsuarioSesion,
): Promise<Discrepancia> {
  try {
    return await enTransaccion(pool, async (client) => {
      const discRes = await q<{
        id_discrepancia: string;
        sku: string;
        id_ubicacion: number;
        diferencia: string;
        cantidad_en_revision: string;
        estado: EstadoDiscrepancia;
      }>(
        client,
        `SELECT id_discrepancia, sku, id_ubicacion, diferencia, cantidad_en_revision, estado
         FROM discrepancias
         WHERE id_discrepancia = $1
         FOR UPDATE`,
        [idDiscrepancia],
      );
      const disc = discRes.rows[0];
      if (!disc) {
        throw errores.noEncontrado('REVISION_NO_ENCONTRADA', `No se encontró la revisión física n.º ${idDiscrepancia}.`);
      }
      if (disc.estado !== 'EN_REVISION') {
        throw errores.conflicto('REVISION_YA_RESUELTA', 'Esta revisión física ya fue resuelta.');
      }

      const saldoRes = await q<{ saldo_logico: string; en_revision: string }>(
        client,
        `SELECT saldo_logico, en_revision
         FROM saldos_inventario
         WHERE sku = $1 AND id_ubicacion = $2
         FOR UPDATE`,
        [disc.sku, disc.id_ubicacion],
      );
      const saldo = saldoRes.rows[0];
      if (!saldo) throw new Error('No se encontró el saldo asociado a la revisión.');

      const logicoAnterior = dec(saldo.saldo_logico);
      const enRevisionAnterior = dec(saldo.en_revision);
      const cantidadLiberada = dec(disc.cantidad_en_revision);
      const nuevaEnRevision = enRevisionAnterior.minus(cantidadLiberada);
      if (nuevaEnRevision.isNegative()) {
        throw errores.inprocesable(
          'REVISION_INCONSISTENTE',
          'Las unidades en revisión del saldo no coinciden con la revisión física abierta.',
        );
      }

      let logicoPosterior = logicoAnterior;
      let idMovAjuste: string | null = null;
      let resumen: string;

      if (dto.decision === 'AJUSTAR') {
        const ajuste = dec(disc.diferencia);
        logicoPosterior = logicoAnterior.plus(ajuste);
        if (logicoPosterior.lessThan(0) || logicoPosterior.lessThan(nuevaEnRevision)) {
          throw errores.inprocesable(
            'AJUSTE_INVALIDO',
            'El ajuste dejaría el saldo lógico por debajo de las unidades en revisión o en negativo.',
            { saldoLogicoActual: logicoAnterior.toNumber(), ajuste: ajuste.toNumber(), enRevisionRestante: nuevaEnRevision.toNumber() },
          );
        }
        idMovAjuste = `AJU-${randomUUID().toUpperCase()}`;
        const tipo = ajuste.isPositive() ? 'AJUSTE_POSITIVO' : 'AJUSTE_NEGATIVO';
        await q(
          client,
          `INSERT INTO movimientos_kardex
             (id_mov, tipo, sku, id_ubicacion, cantidad, saldo_anterior, saldo_posterior,
              id_discrepancia, motivo, registrado_por, registrado_en)
           VALUES ($1, $2, $3, $4, $5::numeric, $6::numeric, $7::numeric, $8, 'Ajuste por conteo físico', $9, now())`,
          [
            idMovAjuste,
            tipo,
            disc.sku,
            disc.id_ubicacion,
            ajuste.toFixed(3),
            logicoAnterior.toFixed(3),
            logicoPosterior.toFixed(3),
            idDiscrepancia,
            actor.id,
          ],
        );
        resumen = `Diferencia de ${disc.sku} resuelta con ajuste de ${fmt(ajuste)} u. (saldo ${fmt(logicoAnterior)} → ${fmt(logicoPosterior)}); se liberaron ${fmt(cantidadLiberada)} u. en revisión.`;
      } else {
        resumen = `Diferencia de ${disc.sku} resuelta sin ajuste de saldo; se liberaron ${fmt(cantidadLiberada)} u. en revisión.`;
      }

      await q(
        client,
        `UPDATE saldos_inventario
         SET saldo_logico = $1::numeric, en_revision = $2::numeric, actualizado_en = now()
         WHERE sku = $3 AND id_ubicacion = $4`,
        [logicoPosterior.toFixed(3), nuevaEnRevision.toFixed(3), disc.sku, disc.id_ubicacion],
      );

      await q(
        client,
        `UPDATE discrepancias
         SET estado = 'RESUELTA', resuelta_por = $1, resuelta_en = now(), decision = $2,
             observacion_resolucion = $3, id_mov_ajuste = $4
         WHERE id_discrepancia = $5`,
        [actor.id, dto.decision, dto.observacion.trim(), idMovAjuste, idDiscrepancia],
      );

      // Evaluar alertas después de actualizar el saldo (misma transacción).
      const parametrosRes = await q<{ umbral_critico: string | null }>(
        client,
        `SELECT umbral_critico FROM parametros_reposicion WHERE sku = $1 AND id_ubicacion = $2`,
        [disc.sku, disc.id_ubicacion],
      );
      const umbralFila = parametrosRes.rows[0]?.umbral_critico;
      const umbral = umbralFila === null || umbralFila === undefined ? null : Number(umbralFila);
      const disponibleVenta = logicoPosterior.minus(nuevaEnRevision).toNumber();
      let alertas = { resueltas: 0, activadas: 0 };
      if (umbral !== null && (!logicoPosterior.equals(logicoAnterior) || cantidadLiberada.greaterThan(0))) {
        alertas = await evaluarAlertasStock(client, {
          sku: disc.sku,
          idUbicacion: disc.id_ubicacion,
          disponibleVenta,
          umbral,
          idMov: idMovAjuste,
          actor,
        });
      }

      await registrarEvento(client, {
        tipo: 'DISCREPANCIA_RESUELTA',
        entidad: 'DISCREPANCIA',
        entidadId: String(idDiscrepancia),
        actor,
        resumen,
        idMov: idMovAjuste,
        detalle: {
          idDiscrepancia,
          sku: disc.sku,
          decision: dto.decision,
          diferencia: Number(disc.diferencia),
          saldoAnterior: logicoAnterior.toNumber(),
          saldoPosterior: logicoPosterior.toNumber(),
          cantidadEnRevisionLiberada: cantidadLiberada.toNumber(),
          enRevisionRestante: nuevaEnRevision.toNumber(),
          idMovAjuste,
          observacion: dto.observacion.trim(),
          alertasResueltas: alertas.resueltas,
          alertasActivadas: alertas.activadas,
        },
      });

      if (idMovAjuste) {
        const resultadoAjuste = await obtenerMovimientoResultado(client, idMovAjuste);
        if (resultadoAjuste) await guardarResultadoMovimiento(client, idMovAjuste, resultadoAjuste);
      }

      const actualizada = await obtenerDiscrepancia(client, idDiscrepancia);
      if (!actualizada) throw new Error('No se pudo recuperar la revisión resuelta.');
      return actualizada;
    });
  } catch (error) {
    if (esHttpError(error)) {
      await registrarEventoAislado(pool, {
        tipo: 'DISCREPANCIA_RECHAZADA',
        entidad: 'DISCREPANCIA',
        entidadId: String(idDiscrepancia),
        actor,
        resultado: 'RECHAZADO',
        codigoError: error.codigo,
        resumen: `Resolución de la revisión n.º ${idDiscrepancia} rechazada: ${error.message}`,
        detalle: { idDiscrepancia, decision: dto.decision, codigo: error.codigo, motivo: error.message },
      });
    }
    throw error;
  }
}
