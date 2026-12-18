import type { Pool } from 'pg';
import { z } from 'zod';
import type { AjusteAuditoria, EventoAuditoria, ResultadoEvento, TipoMovimiento } from '@construmax/domain';
import { q } from '../../db/query';
import { aNumero, aNumeroONull } from '../../lib/numeros';
import { limiteQuerySchema } from '../../lib/validation';
import { listarEventosAuditoria, type EventoAuditoriaFila } from './auditoria.repo';

export const eventosQuerySchema = z.object({
  limite: limiteQuerySchema,
  resultado: z.enum(['OK', 'RECHAZADO']).optional(),
  tipo: z.string().trim().max(48).optional(),
});

export async function listarEventos(
  pool: Pool,
  filtros: { limite: number; resultado?: ResultadoEvento; tipo?: string },
): Promise<EventoAuditoria[]> {
  const filas = await listarEventosAuditoria(pool, filtros);
  return filas.map((f: EventoAuditoriaFila) => ({
    id: Number(f.id_evento),
    fecha: new Date(f.creado_en).toISOString(),
    tipo: f.tipo,
    entidad: f.entidad,
    entidadId: f.entidad_id,
    actor: f.actor_email,
    rol: f.actor_rol,
    resultado: f.resultado,
    codigoError: f.codigo_error,
    resumen: f.resumen,
    idMov: f.id_mov,
    detalle: f.detalle,
  }));
}

interface FilaAjuste {
  id_mov: string;
  registrado_en: Date;
  tipo: TipoMovimiento;
  sku: string;
  producto: string;
  unidad: string;
  ubicacion: string;
  cantidad: string;
  saldo_anterior: string;
  saldo_posterior: string;
  motivo: string | null;
  id_oc: string | null;
  num_linea: number | null;
  costo_unitario: string | null;
  registrado_por: string;
  id_discrepancia: string | null;
  id_mov_referencia: string | null;
}

/** Historial de ajustes del kardex (solo ajustes por conteo físico u contra-asientos). */
export async function listarAjustes(pool: Pool, limite = 100): Promise<AjusteAuditoria[]> {
  const { rows } = await q<FilaAjuste>(
    pool,
    `SELECT m.id_mov, m.registrado_en, m.tipo, m.sku, p.nombre AS producto, um.codigo AS unidad,
            ub.nombre AS ubicacion, m.cantidad, m.saldo_anterior, m.saldo_posterior, m.motivo,
            m.id_oc, m.num_linea, m.costo_unitario, u.nombre AS registrado_por,
            m.id_discrepancia, m.id_mov_referencia
     FROM movimientos_kardex m
     JOIN productos p ON p.sku = m.sku
     JOIN unidades_medida um ON um.id_unidad = p.id_unidad
     JOIN ubicaciones ub ON ub.id_ubicacion = m.id_ubicacion
     JOIN usuarios u ON u.id_usuario = m.registrado_por
     WHERE m.tipo IN ('AJUSTE_POSITIVO', 'AJUSTE_NEGATIVO')
     ORDER BY m.registrado_en DESC, m.id_mov DESC
     LIMIT $1`,
    [limite],
  );
  return rows.map((f) => ({
    idMov: f.id_mov,
    fecha: new Date(f.registrado_en).toISOString(),
    tipo: f.tipo,
    sku: f.sku,
    producto: f.producto,
    unidad: f.unidad,
    ubicacion: f.ubicacion,
    cantidad: aNumero(f.cantidad),
    saldoAnterior: aNumero(f.saldo_anterior),
    saldoPosterior: aNumero(f.saldo_posterior),
    motivo: f.motivo,
    idOc: f.id_oc,
    numLinea: f.num_linea,
    costoUnitario: aNumeroONull(f.costo_unitario),
    registradoPor: f.registrado_por,
    idDiscrepancia: f.id_discrepancia === null ? null : Number(f.id_discrepancia),
    idMovReferencia: f.id_mov_referencia,
  }));
}
