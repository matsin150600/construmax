import type { UsuarioSesion } from '@construmax/domain';
import { q, type Db } from '../../db/query';
import { registrarEvento } from '../auditoria/auditoria.repo';
import { fmt } from '../../lib/numeros';

export interface EvaluacionAlertas {
  resueltas: number;
  activadas: number;
}

type ActorBasico = Pick<UsuarioSesion, 'id' | 'email' | 'rol'>;

/**
 * Evalúa las alertas de stock bajo de un producto/ubicación.
 *
 * IMPORTANTE: debe invocarse SIEMPRE después de actualizar el saldo (y, en
 * recepciones, después de actualizar el pendiente de la línea y el estado de
 * la orden) dentro de la misma transacción. Si la transacción falla, la
 * resolución de alertas también se revierte.
 *
 * Regla:
 *   · disponibleVenta > umbral de la alerta  → se resuelve la alerta activa.
 *   · umbral del producto definido y disponibleVenta <= umbral, sin alerta
 *     activa → se activa una nueva alerta.
 */
export async function evaluarAlertasStock(
  client: Db,
  params: {
    sku: string;
    idUbicacion: number;
    disponibleVenta: number;
    umbral: number | null;
    /** Movimiento que originó la evaluación. `null` si no hubo movimiento (p. ej. liberar revisión sin ajuste). */
    idMov: string | null;
    actor: ActorBasico;
  },
): Promise<EvaluacionAlertas> {
  const { sku, idUbicacion, disponibleVenta, umbral, idMov, actor } = params;
  let resueltas = 0;
  let activadas = 0;

  const activas = await q<{ id_alerta: string; umbral: string }>(
    client,
    `SELECT id_alerta, umbral
     FROM alertas_stock
     WHERE sku = $1 AND id_ubicacion = $2 AND estado = 'ACTIVA'
     FOR UPDATE`,
    [sku, idUbicacion],
  );

  for (const alerta of activas.rows) {
    const umbralAlerta = Number(alerta.umbral);
    if (disponibleVenta > umbralAlerta) {
      await q(
        client,
        `UPDATE alertas_stock
         SET estado = 'RESUELTA', resuelta_en = now(), id_mov_resolucion = $1,
             motivo_resolucion = $2
         WHERE id_alerta = $3`,
        [idMov, 'Reposición recibida', alerta.id_alerta],
      );
      await registrarEvento(client, {
        tipo: 'ALERTA_RESUELTA',
        entidad: 'ALERTA',
        entidadId: String(alerta.id_alerta),
        actor,
        resumen: `Alerta de stock bajo resuelta para ${sku}: disponible ${fmt(disponibleVenta)} u. supera el umbral de ${fmt(umbralAlerta)} u.`,
        idMov,
        detalle: { sku, umbral: umbralAlerta, disponibleVenta, idMov },
      });
      resueltas += 1;
    }
  }

  const quedanActivas = activas.rows.length - resueltas;
  if (umbral !== null && disponibleVenta <= umbral && quedanActivas === 0) {
    const insertada = await q<{ id_alerta: string }>(
      client,
      `INSERT INTO alertas_stock (sku, id_ubicacion, umbral, saldo_al_activar, id_mov_activacion)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (sku, id_ubicacion) WHERE estado = 'ACTIVA' DO NOTHING
       RETURNING id_alerta`,
      [sku, idUbicacion, umbral.toFixed(3), disponibleVenta.toFixed(3), idMov],
    );
    const idAlerta = insertada.rows[0]?.id_alerta;
    if (idAlerta) {
      await registrarEvento(client, {
        tipo: 'ALERTA_ACTIVADA',
        entidad: 'ALERTA',
        entidadId: String(idAlerta),
        actor,
        resumen: `Alerta de stock bajo activada para ${sku}: disponible ${fmt(disponibleVenta)} u. (umbral ${fmt(umbral)} u.).`,
        idMov,
        detalle: { sku, umbral, disponibleVenta, idMov },
      });
      activadas += 1;
    }
  }

  return { resueltas, activadas };
}
