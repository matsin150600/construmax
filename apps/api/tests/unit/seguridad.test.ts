import { describe, expect, it } from 'vitest';
import { hashPassword, verifyPassword } from '../../src/lib/password';
import { firmarToken, verificarToken } from '../../src/lib/jwt';
import type { UsuarioSesion } from '@construmax/domain';

const SECRETO = 'secreto-de-pruebas-construmax-2026-0123456789abcdef';

const usuario: UsuarioSesion = {
  id: 7,
  email: 'almacen@construmax.pe',
  nombre: 'Carlos Mendoza',
  rol: 'ALMACEN',
};

describe('hash de contraseñas (scrypt)', () => {
  it('genera un hash con sal aleatoria y verifica la contraseña correcta', () => {
    const hash1 = hashPassword('Clave#Segura2026');
    const hash2 = hashPassword('Clave#Segura2026');
    expect(hash1).not.toBe(hash2);
    expect(hash1).toMatch(/^scrypt\$[0-9a-f]{32}\$[0-9a-f]{128}$/);
    expect(verifyPassword('Clave#Segura2026', hash1)).toBe(true);
    expect(verifyPassword('Clave#Segura2026', hash2)).toBe(true);
  });

  it('rechaza una contraseña incorrecta', () => {
    const hash = hashPassword('Clave#Segura2026');
    expect(verifyPassword('Clave#Segura2027', hash)).toBe(false);
    expect(verifyPassword('', hash)).toBe(false);
  });

  it('no lanza con hashes mal formados', () => {
    expect(verifyPassword('x', '')).toBe(false);
    expect(verifyPassword('x', 'scrypt$zz$zz')).toBe(false);
    expect(verifyPassword('x', 'bcrypt$00$00')).toBe(false);
    expect(verifyPassword('x', 'scrypt$00$00')).toBe(false);
  });
});

describe('tokens JWT (HS256)', () => {
  it('firma y verifica un token propio', async () => {
    const { token, expiraEn } = await firmarToken(usuario, SECRETO, 30);
    expect(new Date(expiraEn).getTime()).toBeGreaterThan(Date.now());
    const verificado = await verificarToken(token, SECRETO);
    expect(verificado).toEqual(usuario);
  });

  it('rechaza tokens con otro secreto o manipulados', async () => {
    const { token } = await firmarToken(usuario, SECRETO, 30);
    expect(await verificarToken(token, `${SECRETO}-otro`)).toBeNull();
    expect(await verificarToken(`${token}x`, SECRETO)).toBeNull();
    expect(await verificarToken('no-es-un-token', SECRETO)).toBeNull();
  });

  it('rechaza un token expirado', async () => {
    const { token } = await firmarToken(usuario, SECRETO, -1);
    expect(await verificarToken(token, SECRETO)).toBeNull();
  });
});
