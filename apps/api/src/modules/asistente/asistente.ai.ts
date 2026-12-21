import { z } from 'zod';
import type { RespuestaAsistente } from '@construmax/domain';
import type { ConfigIa } from '../../config/env';
import type { Logger } from '../../lib/logger';

/**
 * Capa de IA OPCIONAL para el asistente operativo (P7).
 *
 * Garantías:
 *  · Sin AI_API_KEY configurada no se llama a ningún proveedor: el asistente
 *    responde de forma 100 % determinista con `responderConsulta()`.
 *  · La IA solo reformula la respuesta ya calculada con datos reales de la
 *    base; no recibe la pregunta como única fuente ni puede inventar cifras.
 *  · La respuesta del proveedor debe ser JSON válido (`{ "respuesta": "..." }`)
 *    validado con Zod.
 *  · Cualquier error, timeout o JSON inválido hace fallback a la respuesta
 *    determinista original sin afectar la operación.
 */
export const respuestaIaSchema = z.object({
  respuesta: z.string().trim().min(1, 'La respuesta no puede estar vacía.').max(2000, 'La respuesta es demasiado larga.'),
});

export type RespuestaIa = z.infer<typeof respuestaIaSchema>;

const PROMPT_SISTEMA = [
  'Eres el asistente operativo de CONSTRUMAX (inventario y abastecimiento).',
  'Recibirás una pregunta del usuario y una RESPUESTA VERIFICADA calculada con datos reales de la base.',
  'Reformula la respuesta verificada en español claro y breve, sin agregar, estimar ni inventar cifras, productos, fechas ni hechos.',
  'Si la respuesta verificada dice que no hay datos registrados o que no se estiman valores, respeta esa limitación.',
  'Devuelve EXCLUSIVAMENTE un objeto JSON con la forma {"respuesta":"..."} y nada más.',
].join(' ');

export function iaHabilitada(config: ConfigIa | undefined | null): config is ConfigIa & { apiUrl: string; apiKey: string } {
  return Boolean(config?.apiUrl && config.apiKey);
}

function extraerContenido(cuerpo: unknown): unknown {
  if (!cuerpo || typeof cuerpo !== 'object') return null;
  const obj = cuerpo as Record<string, unknown>;
  if (typeof obj.respuesta === 'string') return { respuesta: obj.respuesta };

  const choices = obj.choices;
  if (!Array.isArray(choices) || choices.length === 0) return null;
  const primera = choices[0] as Record<string, unknown> | undefined;
  const mensaje = primera?.message as Record<string, unknown> | undefined;
  const contenido = mensaje?.content;
  if (typeof contenido === 'string') {
    try {
      return JSON.parse(contenido);
    } catch {
      return null;
    }
  }
  if (Array.isArray(contenido)) {
    const texto = contenido
      .map((parte) => {
        if (typeof parte === 'string') return parte;
        if (parte && typeof parte === 'object' && typeof (parte as { text?: unknown }).text === 'string') {
          return (parte as { text: string }).text;
        }
        return '';
      })
      .join('')
      .trim();
    if (!texto) return null;
    try {
      return JSON.parse(texto);
    } catch {
      return null;
    }
  }
  return null;
}

export interface OpcionesMejoraIa {
  pregunta: string;
  base: RespuestaAsistente;
  config: ConfigIa;
  logger?: Pick<Logger, 'warn'>;
  /** Inyectable para pruebas unitarias; por defecto `fetch` global. */
  fetchImpl?: typeof fetch;
}

export async function mejorarRespuestaConIa(opciones: OpcionesMejoraIa): Promise<RespuestaAsistente> {
  const { pregunta, base, config, logger } = opciones;
  if (!iaHabilitada(config)) return base;
  // Solo se reformulan respuestas con datos registrados; nunca se reescriben
  // las negativas (DATOS_NO_REGISTRADOS) ni la ayuda.
  if (base.tipo !== 'CONSULTA') return base;

  const fetchFn = opciones.fetchImpl ?? fetch;
  const controlador = new AbortController();
  const temporizador = setTimeout(() => controlador.abort(), config.timeoutMs);
  try {
    const respuestaHttp = await fetchFn(config.apiUrl, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
        authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify({
        model: config.modelo,
        temperature: 0,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: PROMPT_SISTEMA },
          {
            role: 'user',
            content: JSON.stringify({ pregunta, respuestaVerificada: base.respuesta }),
          },
        ],
      }),
      signal: controlador.signal,
    });
    if (!respuestaHttp.ok) {
      throw new Error(`El proveedor de IA respondió HTTP ${respuestaHttp.status}.`);
    }
    const cuerpo: unknown = await respuestaHttp.json();
    const validada = respuestaIaSchema.safeParse(extraerContenido(cuerpo));
    if (!validada.success) {
      throw new Error('La respuesta del proveedor de IA no tiene el formato JSON esperado.');
    }
    return { ...base, respuesta: validada.data.respuesta, origen: 'IA' };
  } catch (error) {
    logger?.warn(
      { err: error instanceof Error ? error.message : String(error) },
      'Capa IA no disponible; se devuelve la respuesta determinista',
    );
    return base;
  } finally {
    clearTimeout(temporizador);
  }
}
