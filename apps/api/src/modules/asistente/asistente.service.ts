import type { Pool } from 'pg';
import { z } from 'zod';
import type { RespuestaAsistente } from '@construmax/domain';
import { listarExistencias } from '../inventario/existencias.service';
import { listarOrdenesCompra } from '../recepciones/ordenes.service';
import { listarReposicion } from '../reposicion/reposicion.service';
import { responderConsulta } from './asistente.logic';

export const consultaSchema = z.object({
  pregunta: z
    .string({ error: 'Escriba su consulta.' })
    .trim()
    .min(2, 'Escriba una consulta de al menos 2 caracteres.')
    .max(500, 'La consulta admite como máximo 500 caracteres.'),
});

/**
 * Asistente operativo determinista: consulta la base real en cada pregunta y
 * responde solo con datos registrados. No usa modelos generativos ni estima
 * valores ausentes.
 */
export async function consultarAsistente(pool: Pool, pregunta: string): Promise<RespuestaAsistente> {
  const [existencias, ordenes, reposicion] = await Promise.all([
    listarExistencias(pool),
    listarOrdenesCompra(pool),
    listarReposicion(pool),
  ]);
  return responderConsulta(pregunta, {
    existencias: existencias.items,
    ordenes,
    reposicion,
  });
}
