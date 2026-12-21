import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from '@/app/api/auth/login/route';
import { COOKIE_SESION } from '@/lib/jwt-web';

function peticion(cuerpo: unknown): Request {
  return new Request('http://localhost:3000/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: typeof cuerpo === 'string' ? cuerpo : JSON.stringify(cuerpo),
  });
}

function respuestaJson(cuerpo: unknown, status = 200): Response {
  return new Response(JSON.stringify(cuerpo), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function cookieDe(respuesta: Response): string {
  return respuesta.headers.get('set-cookie') ?? '';
}

function maxAgeDe(cookie: string): number {
  const match = /Max-Age=(\d+)/i.exec(cookie);
  expect(match, `la cookie no define Max-Age: ${cookie}`).not.toBeNull();
  return Number(match![1]);
}

const USUARIO = {
  id: 1,
  email: 'almacen@construmax.pe',
  nombre: 'Carlos Mendoza',
  rol: 'ALMACEN',
};

describe('POST /api/auth/login · sesión httpOnly contra la API', () => {
  const envAnterior = {
    API_URL: process.env.API_URL,
    COOKIE_SECURE: process.env.COOKIE_SECURE,
  };
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    process.env.API_URL = 'http://api.test:4000/';
    delete process.env.COOKIE_SECURE;
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    if (envAnterior.API_URL === undefined) delete process.env.API_URL;
    else process.env.API_URL = envAnterior.API_URL;
    if (envAnterior.COOKIE_SECURE === undefined) delete process.env.COOKIE_SECURE;
    else process.env.COOKIE_SECURE = envAnterior.COOKIE_SECURE;
  });

  it('rechaza un cuerpo que no es JSON válido sin llamar a la API', async () => {
    const res = await POST(peticion('{no-es-json'));
    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({
      error: { codigo: 'JSON_INVALIDO', mensaje: expect.any(String) },
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('reenvía credenciales a la API y devuelve error 502 si no está disponible', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('fetch failed'));
    const res = await POST(peticion({ email: USUARIO.email, password: 'Almacen#2026' }));
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({
      error: { codigo: 'API_NO_DISPONIBLE', mensaje: expect.any(String) },
    });
    expect(cookieDe(res)).toBe('');

    expect(fetchMock).toHaveBeenCalledWith(
      'http://api.test:4000/api/auth/login',
      expect.objectContaining({
        method: 'POST',
        cache: 'no-store',
        body: JSON.stringify({ email: USUARIO.email, password: 'Almacen#2026' }),
      }),
    );
    const init = fetchMock.mock.calls[0]![1] as RequestInit;
    expect(new Headers(init.headers).get('content-type')).toBe('application/json');
  });

  it('hace passthrough del estado y el cuerpo cuando la API rechaza el login', async () => {
    const errorApi = {
      error: { codigo: 'CREDENCIALES_INVALIDAS', mensaje: 'Correo o contraseña incorrectos.' },
    };
    fetchMock.mockResolvedValueOnce(respuestaJson(errorApi, 401));

    const res = await POST(peticion({ email: USUARIO.email, password: 'incorrecta' }));
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual(errorApi);
    expect(cookieDe(res)).toBe('');

    fetchMock.mockResolvedValueOnce(respuestaJson(errorApi, 429));
    const limitado = await POST(peticion({ email: USUARIO.email, password: 'incorrecta' }));
    expect(limitado.status).toBe(429);
    expect(cookieDe(limitado)).toBe('');
  });

  it('si la API responde no-OK sin JSON devuelve un error interno con el mismo estado', async () => {
    fetchMock.mockResolvedValueOnce(new Response('sin cuerpo', { status: 503 }));
    const res = await POST(peticion({ email: USUARIO.email, password: 'x' }));
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({
      error: { codigo: 'ERROR_INTERNO', mensaje: expect.any(String) },
    });
  });

  it('si la API responde OK sin token válido devuelve 502 RESPUESTA_API_INVALIDA', async () => {
    for (const cuerpo of [{}, { token: 123 }, { token: '' }, null]) {
      fetchMock.mockResolvedValueOnce(respuestaJson(cuerpo, 200));
      const res = await POST(peticion({ email: USUARIO.email, password: 'x' }));
      expect(res.status).toBe(502);
      expect(await res.json()).toEqual({
        error: { codigo: 'RESPUESTA_API_INVALIDA', mensaje: expect.any(String) },
      });
      expect(cookieDe(res)).toBe('');
    }
  });

  it('guarda el JWT en una cookie httpOnly y no expone el token en el cuerpo', async () => {
    const expiraEn = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
    fetchMock.mockResolvedValueOnce(respuestaJson({ token: 'jwt-de-prueba', expiraEn, usuario: USUARIO }, 200));

    const res = await POST(peticion({ email: USUARIO.email, password: 'Almacen#2026' }));
    expect(res.status).toBe(200);
    const cuerpo = (await res.json()) as Record<string, unknown>;
    expect(cuerpo).toEqual({ usuario: USUARIO, expiraEn });
    expect(cuerpo.token).toBeUndefined();

    const cookie = cookieDe(res);
    expect(cookie).toContain(`${COOKIE_SESION}=jwt-de-prueba`);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    expect(cookie).toContain('Path=/');
    expect(cookie).not.toMatch(/;\s*Secure/i);
    const maxAge = maxAgeDe(cookie);
    expect(maxAge).toBeGreaterThan(7100);
    expect(maxAge).toBeLessThanOrEqual(7200);
  });

  it('marca la cookie como Secure cuando COOKIE_SECURE=true', async () => {
    process.env.COOKIE_SECURE = 'true';
    const expiraEn = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    fetchMock.mockResolvedValueOnce(respuestaJson({ token: 'jwt-seguro', expiraEn, usuario: USUARIO }, 200));

    const res = await POST(peticion({ email: USUARIO.email, password: 'Almacen#2026' }));
    expect(res.status).toBe(200);
    expect(cookieDe(res)).toMatch(/;\s*Secure/i);
    expect(cookieDe(res)).toMatch(/HttpOnly/i);
  });

  it('si expiraEn es inválido o ya venció, acota Max-Age a 8 h o a 60 s', async () => {
    fetchMock.mockResolvedValueOnce(respuestaJson({ token: 'jwt-1', expiraEn: 'no-es-fecha', usuario: USUARIO }, 200));
    const invalido = await POST(peticion({ email: USUARIO.email, password: 'x' }));
    expect(invalido.status).toBe(200);
    expect(maxAgeDe(cookieDe(invalido))).toBe(8 * 60 * 60);

    fetchMock.mockResolvedValueOnce(
      respuestaJson({ token: 'jwt-2', expiraEn: new Date(Date.now() - 10 * 60 * 1000).toISOString(), usuario: USUARIO }, 200),
    );
    const vencido = await POST(peticion({ email: USUARIO.email, password: 'x' }));
    expect(vencido.status).toBe(200);
    expect(maxAgeDe(cookieDe(vencido))).toBe(60);

    fetchMock.mockResolvedValueOnce(respuestaJson({ token: 'jwt-3', usuario: USUARIO }, 200));
    const sinFecha = await POST(peticion({ email: USUARIO.email, password: 'x' }));
    expect(sinFecha.status).toBe(200);
    expect(maxAgeDe(cookieDe(sinFecha))).toBe(8 * 60 * 60);
  });
});
