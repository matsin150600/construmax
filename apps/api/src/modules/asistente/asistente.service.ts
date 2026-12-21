import type { Pool } from 'pg';
import { z } from 'zod';
import type { RespuestaAsistente } from '@construmax/domain';
import type { ConfigIa } from '../../config/env';
import type { Logger } from '../../lib/logger';
import { listarExistencias } from '../inventario/existencias.service';
import { listarOrdenesCompra } from '../recepciones/ordenes.service';
import { listarReposicion } from '../reposicion/reposicion.service';
import { mejorarRespuestaConIa } from './asistente.ai';
import { responderConsulta } from './asistente.logic';

export const consultaSchema = z.object({
  pregunta: z
    .string({ error: 'Escriba su consulta.' })
    .trim()
    .min(2, 'Escriba una consulta de al menos 2 caracteres.')
    .max(500, 'La consulta admite como máximo 500 caracteres.'),
});

/**
 * Asistente operativo: consulta la base real en cada pregunta y calcula una
 * respuesta determinista solo con datos registrados. Si existe configuración
 * de IA (`AI_API_URL` + `AI_API_KEY`), una capa opcional reformula esa
 * respuesta sin agregar datos; ante cualquier fallo se usa el resultado
 * determinista original.
 */
export async function consultarAsistente(
  pool: Pool,
  pregunta: string,
  configIa?: ConfigIa,
  logger?: Pick<Logger, 'warn'>,
): Promise<RespuestaAsistente> {
  const [existencias, ordenes, reposicion] = await Promise.all([
    listarExistencias(pool),
    listarOrdenesCompra(pool),
    listarReposicion(pool),
  ]);
  const base = responderConsulta(pregunta, {
    existencias: existencias.items,
    ordenes,
    reposicion,
  });
  if (!configIa) return base;
  return mejorarRespuestaConIa({ pregunta, base, config: configIa, logger });
}
