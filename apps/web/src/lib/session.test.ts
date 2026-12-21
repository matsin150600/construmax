import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SignJWT } from 'jose';

const { cookiesMock } = vi.hoisted(() => ({ cookiesMock: vi.fn() }));
vi.mock('next/headers', () => ({ cookies: cookiesMock }));

import { COOKIE_SESION } from './jwt-web';
import { obtenerSesion } from './session';

const SECRETO = 'secreto-de-pruebas-construmax-2026-0123456789abcdef';

async function firmarToken(secret = SECRETO): Promise<string> {
  return new SignJWT({ email: 'admin@construmax.pe', nombre: 'Patricia Vega', rol: 'ADMIN' })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject('4')
    .setIssuer('construmax-api')
    .setAudience('construmax-web')
    .setIssuedAt()
    .setExpirationTime('1h')
    .sign(new TextEncoder().encode(secret));
}

function almacenConCookie(valor?: string) {
  cookiesMock.mockResolvedValue({
    get: (nombre: string) => (nombre === COOKIE_SESION && valor ? { name: nombre, value: valor } : undefined),
  });
}

describe('session · lectura de la cookie httpOnly en el servidor', () => {
  const anterior = process.env.JWT_SECRET;

  beforeEach(() => {
    process.env.JWT_SECRET = SECRETO;
    cookiesMock.mockReset();
  });

  afterEach(() => {
    if (anterior === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = anterior;
  });

  it('devuelve null si no hay cookie de sesión', async () => {
    almacenConCookie(undefined);
    expect(await obtenerSesion()).toBeNull();
  });

  it('devuelve null si el token no es válido o el secreto no coincide', async () => {
    almacenConCookie('token-invalido');
    expect(await obtenerSesion()).toBeNull();

    almacenConCookie(await firmarToken('otro-secreto-de-pruebas-0123456789abcdef'));
    expect(await obtenerSesion()).toBeNull();
  });

  it('devuelve la sesión verificada junto con el token de la cookie', async () => {
    const token = await firmarToken();
    almacenConCookie(token);
    const sesion = await obtenerSesion();
    expect(sesion).not.toBeNull();
    expect(sesion!.token).toBe(token);
    expect(sesion!.usuario).toEqual({
      id: 4,
      email: 'admin@construmax.pe',
      nombre: 'Patricia Vega',
      rol: 'ADMIN',
    });
  });
});
