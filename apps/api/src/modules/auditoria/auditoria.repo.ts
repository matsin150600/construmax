import type { Pool } from 'pg';
import type { ResultadoEvento, Rol, UsuarioSesion } from '@construmax/domain';
import { q, type Db } from '../../db/query';

export interface EventoAuditoriaInput {
  tipo: string;
  entidad: string;
  entidadId: string;
  actor?: Pick<UsuarioSesion, 'id' | 'email' | 'rol'> | null;
  resultado?: ResultadoEvento;
  codigoError?: string | null;
  resumen: string;
  idMov?: string | null;
  detalle?: Record<string, unknown> | null;
}

/**
 * Inserta un evento en la bitácora append-only usando la conexión indicada.
 * Si se pasa un cliente en transacción, el evento se confirma o revierte con
 * la operación principal.
 */
export async function registrarEvento(db: Db, evento: EventoAuditoriaInput): Promise<void> {
  await q(
    db,
    `INSERT INTO eventos_auditoria
       (tipo, entidad, entidad_id, actor_id, actor_email, actor_rol, resultado, codigo_error, resumen, id_mov, detalle)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb)`,
    [
      evento.tipo,
      evento.entidad,
      evento.entidadId.slice(0, 64),
      evento.actor?.id ?? null,
      evento.actor?.email ?? null,
      evento.actor?.rol ?? null,
      evento.resultado ?? 'OK',
      evento.codigoError ?? null,
      evento.resumen.slice(0, 400),
      evento.idMov ?? null,
      evento.detalle ? JSON.stringify(evento.detalle) : null,
    ],
  );
}

/**
 * Registra un evento fuera de la transacción principal (p. ej. intentos
 * rechazados cuyo ROLLBACK ya ocurrió). Nunca lanza: la auditoría de rechazos
 * es best-effort y no debe tapar el error original.
 */
export async function registrarEventoAislado(pool: Pool, evento: EventoAuditoriaInput): Promise<void> {
  try {
    await registrarEvento(pool, evento);
  } catch {
    // Se ignora deliberadamente para no enmascarar el error de negocio.
  }
}

export interface EventoAuditoriaFila {
  id_evento: string;
  creado_en: Date;
  tipo: string;
  entidad: string;
  entidad_id: string;
  actor_email: string | null;
  actor_rol: Rol | null;
  resultado: ResultadoEvento;
  codigo_error: string | null;
  resumen: string;
  id_mov: string | null;
  detalle: Record<string, unknown> | null;
}

export async function listarEventosAuditoria(
  db: Db,
  filtros: { limite: number; resultado?: ResultadoEvento; tipo?: string },
): Promise<EventoAuditoriaFila[]> {
  const condiciones: string[] = [];
  const params: unknown[] = [];
  if (filtros.resultado) {
    params.push(filtros.resultado);
    condiciones.push(`resultado = $${params.length}`);
  }
  if (filtros.tipo) {
    params.push(filtros.tipo);
    condiciones.push(`tipo = $${params.length}`);
  }
  params.push(filtros.limite);
  const where = condiciones.length ? `WHERE ${condiciones.join(' AND ')}` : '';
  const { rows } = await q<EventoAuditoriaFila>(
    db,
    `SELECT id_evento, creado_en, tipo, entidad, entidad_id, actor_email, actor_rol,
            resultado, codigo_error, resumen, id_mov, detalle
     FROM eventos_auditoria
     ${where}
     ORDER BY creado_en DESC, id_evento DESC
     LIMIT $${params.length}`,
    params,
  );
  return rows;
}
