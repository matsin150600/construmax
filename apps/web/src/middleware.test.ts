import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { SignJWT } from 'jose';
import { middleware, config } from './middleware';
import { COOKIE_SESION } from './lib/jwt-web';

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

function peticion(ruta: string, token?: string): NextRequest {
  const headers = new Headers();
  if (token) headers.set('cookie', `${COOKIE_SESION}=${token}`);
  return new NextRequest(`http://localhost:3000${ruta}`, { headers });
}

describe('middleware · protección de rutas operativas', () => {
  const anterior = process.env.JWT_SECRET;

  beforeEach(() => {
    process.env.JWT_SECRET = SECRETO;
  });

  afterEach(() => {
    if (anterior === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = anterior;
  });

  it('redirige a /login sin sesión y conserva la ruta original en next', async () => {
    const res = await middleware(peticion('/existencias?q=cem'));
    expect(res.status).toBe(307);
    const location = new URL(res.headers.get('location')!);
    expect(location.pathname).toBe('/login');
    expect(location.searchParams.get('next')).toBe('/existencias?q=cem');

    const raiz = await middleware(peticion('/'));
    const locationRaiz = new URL(raiz.headers.get('location')!);
    expect(locationRaiz.pathname).toBe('/login');
    expect(locationRaiz.search).toBe('');
  });

  it('rechaza una sesión inválida o expirada como si no existiera', async () => {
    const invalida = await middleware(peticion('/ordenes-compra', 'token-invalido'));
    expect(invalida.status).toBe(307);
    expect(new URL(invalida.headers.get('location')!).pathname).toBe('/login');

    const expirada = await middleware(peticion('/ordenes-compra', await firmarToken('-1h')));
    expect(expirada.status).toBe(307);
  });

  it('permite el acceso con una sesión válida', async () => {
    const res = await middleware(peticion('/existencias', await firmarToken()));
    expect(res.status).toBe(200);
    expect(res.headers.get('x-middleware-next')).toBe('1');
  });

  it('si ya hay sesión, /login redirige al inicio', async () => {
    const res = await middleware(peticion('/login', await firmarToken()));
    expect(res.status).toBe(307);
    expect(new URL(res.headers.get('location')!).pathname).toBe('/');

    const sinSesion = await middleware(peticion('/login'));
    expect(sinSesion.status).toBe(200);
    expect(sinSesion.headers.get('x-middleware-next')).toBe('1');
  });

  it('el matcher excluye API, demo y recursos estáticos', () => {
    expect(config.matcher).toHaveLength(1);
    const patron = new RegExp(`^${config.matcher[0]}$`);
    expect(patron.test('/existencias')).toBe(true);
    expect(patron.test('/ordenes-compra')).toBe(true);
    expect(patron.test('/login')).toBe(true);
    expect(patron.test('/demo')).toBe(false);
    expect(patron.test('/api/proxy/existencias')).toBe(false);
    expect(patron.test('/_next/static/chunk.js')).toBe(false);
    expect(patron.test('/favicon.ico')).toBe(false);
  });
});
