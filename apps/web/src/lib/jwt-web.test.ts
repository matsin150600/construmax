import { describe, expect, it } from 'vitest';
import { SignJWT } from 'jose';
import { COOKIE_SESION, verificarTokenWeb } from './jwt-web';

const SECRETO = 'secreto-de-pruebas-construmax-2026-0123456789abcdef';

function clave(secret = SECRETO): Uint8Array {
  return new TextEncoder().encode(secret);
}

async function firmar(
  claims: Record<string, unknown> = { email: 'almacen@construmax.pe', nombre: 'Carlos Mendoza', rol: 'ALMACEN' },
  opciones: { secret?: string; issuer?: string; audience?: string; subject?: string; exp?: string | number } = {},
): Promise<string> {
  let jwt = new SignJWT(claims)
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(opciones.subject ?? '1')
    .setIssuer(opciones.issuer ?? 'construmax-api')
    .setAudience(opciones.audience ?? 'construmax-web')
    .setIssuedAt()
    .setExpirationTime(opciones.exp ?? '1h');
  return jwt.sign(clave(opciones.secret ?? SECRETO));
}

describe('jwt-web · verificación del token emitido por la API', () => {
  it('acepta un token válido y devuelve el usuario de sesión', async () => {
    const token = await firmar();
    const sesion = await verificarTokenWeb(token, SECRETO);
    expect(sesion).not.toBeNull();
    expect(sesion!.usuario).toEqual({
      id: 1,
      email: 'almacen@construmax.pe',
      nombre: 'Carlos Mendoza',
      rol: 'ALMACEN',
    });
    expect(new Date(sesion!.expiraEn).getTime()).toBeGreaterThan(Date.now());
  });

  it('rechaza tokens ausentes, secretos incorrectos o demasiado cortos', async () => {
    const token = await firmar();
    expect(await verificarTokenWeb('', SECRETO)).toBeNull();
    expect(await verificarTokenWeb(token, undefined)).toBeNull();
    expect(await verificarTokenWeb(token, 'corto')).toBeNull();
    expect(await verificarTokenWeb(token, `${SECRETO}-otro`)).toBeNull();
    expect(await verificarTokenWeb(`${token}x`, SECRETO)).toBeNull();
  });

  it('rechaza tokens con emisor, audiencia, expiración o claims inválidos', async () => {
    expect(await verificarTokenWeb(await firmar({}, { issuer: 'otro-emisor' }), SECRETO)).toBeNull();
    expect(await verificarTokenWeb(await firmar({}, { audience: 'otra-audiencia' }), SECRETO)).toBeNull();
    expect(await verificarTokenWeb(await firmar({}, { exp: '-1h' }), SECRETO)).toBeNull();
    expect(await verificarTokenWeb(await firmar({}, { subject: 'abc' }), SECRETO)).toBeNull();
    expect(
      await verificarTokenWeb(
        await firmar({ email: 'x@construmax.pe', nombre: 'X', rol: 'SUPERADMIN' }),
        SECRETO,
      ),
    ).toBeNull();
    expect(
      await verificarTokenWeb(await firmar({ email: 'x@construmax.pe', nombre: 'X' }), SECRETO),
    ).toBeNull();
  });

  it('usa la cookie de sesión construmax_sesion', () => {
    expect(COOKIE_SESION).toBe('construmax_sesion');
  });
});
