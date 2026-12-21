import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { SignJWT } from 'jose';
import { DELETE, GET, PATCH, POST, PUT } from '@/app/api/proxy/[...path]/route';
import { COOKIE_SESION } from '@/lib/jwt-web';

const SECRETO = 'secreto-de-pruebas-construmax-2026-0123456789abcdef';

async function firmarToken(exp = '1h'): Promise<string> {
  return new SignJWT({ email: 'almacen@construmax.pe', nombre: 'Carlos Mendoza', rol: 'ALMACEN' })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject('1')
    .setIssuer('construmax-api')
    .setAudience('construmax-web')
    .setIssuedAt()
    .setExpirationTime(exp)
    .sign(new TextEncoder().encode(SECRETO));
}

interface OpcionesPeticion {
  method?: string;
  token?: string;
  headers?: Record<string, string>;
  body?: string;
}

function peticion(url: string, opciones: OpcionesPeticion = {}): NextRequest {
  const headers = new Headers(opciones.headers);
  if (opciones.token) headers.set('cookie', `${COOKIE_SESION}=${opciones.token}`);
  return new NextRequest(`http://localhost:3000${url}`, {
    method: opciones.method ?? 'GET',
    headers,
    body: opciones.body,
  });
}

function contexto(path: string[]) {
  return { params: Promise.resolve({ path }) };
}

function respuestaJson(cuerpo: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(cuerpo), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

function cookieDe(respuesta: Response): string {
  return respuesta.headers.get('set-cookie') ?? '';
}

interface Llamada {
  url: string;
  init?: RequestInit;
}

describe('proxy autenticado /api/proxy/[...path]', () => {
  const envAnterior = {
    API_URL: process.env.API_URL,
    JWT_SECRET: process.env.JWT_SECRET,
    COOKIE_SECURE: process.env.COOKIE_SECURE,
  };
  let llamadas: Llamada[];
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    process.env.API_URL = 'http://api.test:4000/';
    process.env.JWT_SECRET = SECRETO;
    delete process.env.COOKIE_SECURE;
    llamadas = [];
    fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      llamadas.push({ url: String(url), init });
      return respuestaJson({ ok: true });
    });
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    for (const clave of ['API_URL', 'JWT_SECRET', 'COOKIE_SECURE'] as const) {
      const valor = envAnterior[clave];
      if (valor === undefined) delete process.env[clave];
      else process.env[clave] = valor;
    }
  });

  it('sin cookie o con token inválido responde 401, borra la cookie y no llama a la API', async () => {
    const sinCookie = await GET(peticion('/api/proxy/existencias'), contexto(['existencias']));
    expect(sinCookie.status).toBe(401);
    expect(await sinCookie.json()).toEqual({
      error: { codigo: 'NO_AUTENTICADO', mensaje: expect.any(String) },
    });
    const cookie = cookieDe(sinCookie);
    expect(cookie).toContain(`${COOKIE_SESION}=;`);
    expect(cookie).toMatch(/Max-Age=0/i);
    expect(cookie).toMatch(/HttpOnly/i);

    const invalido = await GET(peticion('/api/proxy/existencias', { token: 'token-falso' }), contexto(['existencias']));
    expect(invalido.status).toBe(401);
    expect(cookieDe(invalido)).toMatch(/Max-Age=0/i);

    const expirado = await GET(
      peticion('/api/proxy/existencias', { token: await firmarToken('-1h') }),
      contexto(['existencias']),
    );
    expect(expirado.status).toBe(401);

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('reenvía GET con Bearer, query y sin cuerpo, y devuelve la respuesta con no-store', async () => {
    fetchMock.mockImplementationOnce(async (url: string | URL | Request, init?: RequestInit) => {
      llamadas.push({ url: String(url), init });
      return respuestaJson([{ sku: 'CEM-001' }], 200);
    });
    const token = await firmarToken();

    const res = await GET(
      peticion('/api/proxy/existencias?q=cem', { token, headers: { 'content-type': 'application/json' } }),
      contexto(['existencias']),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual([{ sku: 'CEM-001' }]);
    expect(res.headers.get('content-type')).toContain('application/json');
    expect(res.headers.get('cache-control')).toBe('no-store');

    expect(llamadas).toHaveLength(1);
    expect(llamadas[0]!.url).toBe('http://api.test:4000/api/existencias?q=cem');
    const init = llamadas[0]!.init!;
    expect(init.method).toBe('GET');
    expect(init.body).toBeUndefined();
    expect(init.cache).toBe('no-store');
    expect(init.redirect).toBe('manual');
    const headers = new Headers(init.headers);
    expect(headers.get('authorization')).toBe(`Bearer ${token}`);
    expect(headers.get('accept')).toBe('application/json');
    // GET no reenvía content-type aunque el cliente lo envíe.
    expect(headers.get('content-type')).toBeNull();
  });

  it('reenvía POST con cuerpo, content-type e idempotency-key y propaga Idempotent-Replay', async () => {
    fetchMock.mockImplementationOnce(async (url: string | URL | Request, init?: RequestInit) => {
      llamadas.push({ url: String(url), init });
      return respuestaJson({ idOc: 'OC-2026-0007', replay: true }, 200, { 'idempotent-replay': 'true' });
    });
    const token = await firmarToken();
    const cuerpo = JSON.stringify({
      idMov: 'OC-IDEM-0001',
      idProveedor: 3,
      lineas: [{ sku: 'ACR-002', cantidad: 5, precioUnitario: 33.333 }],
    });

    const res = await POST(
      peticion('/api/proxy/ordenes-compra', {
        method: 'POST',
        token,
        body: cuerpo,
        headers: { 'content-type': 'application/json', 'idempotency-key': 'clave-idempotencia-1' },
      }),
      contexto(['ordenes-compra']),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ idOc: 'OC-2026-0007', replay: true });
    expect(res.headers.get('idempotent-replay')).toBe('true');
    expect(res.headers.get('cache-control')).toBe('no-store');

    expect(llamadas[0]!.url).toBe('http://api.test:4000/api/ordenes-compra');
    const init = llamadas[0]!.init!;
    expect(init.method).toBe('POST');
    expect(init.body).toBe(cuerpo);
    const headers = new Headers(init.headers);
    expect(headers.get('authorization')).toBe(`Bearer ${token}`);
    expect(headers.get('content-type')).toBe('application/json');
    expect(headers.get('idempotency-key')).toBe('clave-idempotencia-1');
  });

  it('reenvía PUT, PATCH y DELETE con su método y cuerpo cuando corresponde', async () => {
    const token = await firmarToken();
    const casos: Array<[typeof PUT, string, string]> = [
      [PUT, 'PUT', '/api/proxy/reposicion/parametros/CEM-001'],
      [PATCH, 'PATCH', '/api/proxy/ejemplo'],
      [DELETE, 'DELETE', '/api/proxy/ejemplo/1'],
    ];
    for (const [handler, method, url] of casos) {
      const cuerpo = method === 'DELETE' ? undefined : JSON.stringify({ valor: 1 });
      const res = await handler(
        peticion(url, {
          method,
          token,
          body: cuerpo,
          headers: cuerpo ? { 'content-type': 'application/json' } : undefined,
        }),
        contexto(url.replace('/api/proxy/', '').split('/')),
      );
      expect(res.status).toBe(200);
      const init = llamadas.at(-1)!.init!;
      expect(init.method).toBe(method);
      expect(init.body).toBe(cuerpo);
    }
  });

  it('codifica cada segmento del path y conserva la query', async () => {
    const token = await firmarToken();
    await GET(
      peticion('/api/proxy/movimientos/REC%2F2026%201?incluir=1', { token }),
      contexto(['movimientos', 'REC/2026 1']),
    );
    expect(llamadas[0]!.url).toBe('http://api.test:4000/api/movimientos/REC%2F2026%201?incluir=1');
  });

  it('no envía cuerpo vacío en POST', async () => {
    const token = await firmarToken();
    await POST(peticion('/api/proxy/auth/logout', { method: 'POST', token, body: '' }), contexto(['auth', 'logout']));
    expect(llamadas[0]!.init!.body).toBeUndefined();
  });

  it('si la API responde 401 limpia la cookie y devuelve NO_AUTENTICADO', async () => {
    fetchMock.mockResolvedValueOnce(
      respuestaJson({ error: { codigo: 'NO_AUTENTICADO', mensaje: 'Token vencido' } }, 401),
    );
    const token = await firmarToken();
    const res = await GET(peticion('/api/proxy/auth/me', { token }), contexto(['auth', 'me']));
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({
      error: { codigo: 'NO_AUTENTICADO', mensaje: expect.any(String) },
    });
    const cookie = cookieDe(res);
    expect(cookie).toContain(`${COOKIE_SESION}=;`);
    expect(cookie).toMatch(/Max-Age=0/i);
  });

  it('si la API no está disponible devuelve 502 API_NO_DISPONIBLE', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('fetch failed'));
    const token = await firmarToken();
    const res = await GET(peticion('/api/proxy/existencias', { token }), contexto(['existencias']));
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({
      error: { codigo: 'API_NO_DISPONIBLE', mensaje: expect.any(String) },
    });
  });

  it('propaga el estado y el cuerpo de error de la API sin alterarlos', async () => {
    const errorApi = { error: { codigo: 'STOCK_INSUFICIENTE', mensaje: 'No hay stock.', detalles: { disponible: 2 } } };
    fetchMock.mockResolvedValueOnce(respuestaJson(errorApi, 422));
    const token = await firmarToken();
    const res = await POST(
      peticion('/api/proxy/salidas', {
        method: 'POST',
        token,
        body: JSON.stringify({ idMov: 'SAL-1', sku: 'CEM-001', cantidad: 999 }),
        headers: { 'content-type': 'application/json' },
      }),
      contexto(['salidas']),
    );
    expect(res.status).toBe(422);
    expect(await res.json()).toEqual(errorApi);
    expect(res.headers.get('cache-control')).toBe('no-store');
  });
});
