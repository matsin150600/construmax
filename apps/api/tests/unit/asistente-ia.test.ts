import { describe, expect, it } from 'vitest';
import type { RespuestaAsistente } from '@construmax/domain';
import type { ConfigIa } from '../../src/config/env';
import {
  iaHabilitada,
  mejorarRespuestaConIa,
  respuestaIaSchema,
} from '../../src/modules/asistente/asistente.ai';

const BASE: RespuestaAsistente = {
  tipo: 'CONSULTA',
  respuesta: 'Hay 13 unidades disponibles de TUB-004 (16 lógicas, 3 en revisión).',
  sugerencias: ['¿Qué productos tienen stock bajo?'],
};

const CONFIG: ConfigIa = {
  apiUrl: 'https://ia.example.test/v1/chat/completions',
  apiKey: 'clave-de-prueba',
  modelo: 'gpt-4o-mini',
  timeoutMs: 200,
};

function respuestaOpenAi(contenido: string, status = 200): Response {
  return new Response(
    JSON.stringify({
      id: 'chatcmpl-1',
      choices: [{ index: 0, message: { role: 'assistant', content: contenido } }],
    }),
    { status, headers: { 'content-type': 'application/json' } },
  );
}

describe('capa de IA opcional del asistente (P7)', () => {
  it('está deshabilitada si falta AI_API_KEY o AI_API_URL', () => {
    expect(iaHabilitada(CONFIG)).toBe(true);
    expect(iaHabilitada({ ...CONFIG, apiKey: null })).toBe(false);
    expect(iaHabilitada({ ...CONFIG, apiKey: '' })).toBe(false);
    expect(iaHabilitada({ ...CONFIG, apiUrl: null })).toBe(false);
    expect(iaHabilitada(undefined)).toBe(false);
    expect(iaHabilitada(null)).toBe(false);
  });

  it('sin API key devuelve la respuesta determinista y nunca llama a fetch', async () => {
    let llamadas = 0;
    const fetchImpl = (async () => {
      llamadas += 1;
      return respuestaOpenAi(JSON.stringify({ respuesta: 'No debería usarse' }));
    }) as unknown as typeof fetch;

    const resultado = await mejorarRespuestaConIa({
      pregunta: '¿Cuánto TUB-004 puedo vender?',
      base: BASE,
      config: { ...CONFIG, apiKey: null },
      fetchImpl,
    });
    expect(llamadas).toBe(0);
    expect(resultado).toBe(BASE);
    expect(resultado.origen).toBeUndefined();
  });

  it('reformula la respuesta verificada con un proveedor compatible OpenAI y marca origen IA', async () => {
    let cuerpoEnviado: Record<string, unknown> | null = null;
    let cabeceraAuth: string | null = null;
    let urlLlamada = '';
    const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
      urlLlamada = String(url);
      cabeceraAuth = new Headers(init?.headers).get('authorization');
      cuerpoEnviado = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return respuestaOpenAi(JSON.stringify({ respuesta: 'Puede vender 13 unidades de TUB-004; 3 están en revisión física.' }));
    }) as unknown as typeof fetch;

    const resultado = await mejorarRespuestaConIa({
      pregunta: '¿Cuánto TUB-004 puedo vender?',
      base: BASE,
      config: CONFIG,
      fetchImpl,
    });

    expect(resultado).toEqual({
      ...BASE,
      respuesta: 'Puede vender 13 unidades de TUB-004; 3 están en revisión física.',
      origen: 'IA',
    });
    expect(urlLlamada).toBe(CONFIG.apiUrl);
    expect(cabeceraAuth).toBe(`Bearer ${CONFIG.apiKey}`);
    expect(cuerpoEnviado).toMatchObject({ model: CONFIG.modelo, temperature: 0 });
    const mensajes = cuerpoEnviado!.messages as Array<{ role: string; content: string }>;
    // La IA recibe la respuesta ya calculada por el backend, no solo la pregunta.
    expect(mensajes[1]!.content).toContain(BASE.respuesta);
  });

  it('acepta también un cuerpo JSON directo con { respuesta }', async () => {
    const fetchImpl = (async () =>
      new Response(JSON.stringify({ respuesta: 'Respuesta reformulada directa.' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })) as unknown as typeof fetch;

    const resultado = await mejorarRespuestaConIa({ pregunta: 'consulta', base: BASE, config: CONFIG, fetchImpl });
    expect(resultado.respuesta).toBe('Respuesta reformulada directa.');
    expect(resultado.origen).toBe('IA');
  });

  it('ante JSON inválido del proveedor hace fallback a la respuesta determinista', async () => {
    const fetchImpl = (async () => respuestaOpenAi('esto no es JSON')) as unknown as typeof fetch;
    const resultado = await mejorarRespuestaConIa({ pregunta: 'consulta', base: BASE, config: CONFIG, fetchImpl });
    expect(resultado).toBe(BASE);
    expect(resultado.origen).toBeUndefined();
  });

  it('ante JSON válido con forma incorrecta o respuesta vacía hace fallback', async () => {
    for (const contenido of [JSON.stringify({ otra: 'cosa' }), JSON.stringify({ respuesta: '   ' })]) {
      const fetchImpl = (async () => respuestaOpenAi(contenido)) as unknown as typeof fetch;
      const resultado = await mejorarRespuestaConIa({ pregunta: 'consulta', base: BASE, config: CONFIG, fetchImpl });
      expect(resultado).toBe(BASE);
    }
  });

  it('ante un error HTTP del proveedor hace fallback sin romper la consulta', async () => {
    const fetchImpl = (async () => respuestaOpenAi('error', 500)) as unknown as typeof fetch;
    const resultado = await mejorarRespuestaConIa({ pregunta: 'consulta', base: BASE, config: CONFIG, fetchImpl });
    expect(resultado).toBe(BASE);
  });

  it('ante un timeout (AbortController) hace fallback a la respuesta determinista', async () => {
    const fetchImpl = ((_url: string | URL | Request, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        const abortar = () => reject(Object.assign(new Error('abortado'), { name: 'AbortError' }));
        if (init?.signal?.aborted) {
          abortar();
          return;
        }
        init?.signal?.addEventListener('abort', abortar);
      })) as unknown as typeof fetch;

    const inicio = Date.now();
    const resultado = await mejorarRespuestaConIa({
      pregunta: 'consulta',
      base: BASE,
      config: { ...CONFIG, timeoutMs: 20 },
      fetchImpl,
    });
    expect(resultado).toBe(BASE);
    expect(Date.now() - inicio).toBeLessThan(1000);
  });

  it('nunca reenvía a la IA respuestas DATOS_NO_REGISTRADOS ni AYUDA', async () => {
    let llamadas = 0;
    const fetchImpl = (async () => {
      llamadas += 1;
      return respuestaOpenAi(JSON.stringify({ respuesta: 'inventada' }));
    }) as unknown as typeof fetch;

    for (const tipo of ['DATOS_NO_REGISTRADOS', 'AYUDA'] as const) {
      const base: RespuestaAsistente = { tipo, respuesta: 'No hay datos registrados para esa consulta.', sugerencias: [] };
      const resultado = await mejorarRespuestaConIa({ pregunta: 'consulta', base, config: CONFIG, fetchImpl });
      expect(resultado).toBe(base);
      expect(resultado.origen).toBeUndefined();
    }
    expect(llamadas).toBe(0);
  });

  it('valida el esquema de respuesta de la IA con Zod', () => {
    expect(respuestaIaSchema.safeParse({ respuesta: 'ok' }).success).toBe(true);
    expect(respuestaIaSchema.safeParse({ respuesta: '' }).success).toBe(false);
    expect(respuestaIaSchema.safeParse({}).success).toBe(false);
    expect(respuestaIaSchema.safeParse({ respuesta: 'x'.repeat(2001) }).success).toBe(false);
  });
});
