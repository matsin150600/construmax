import { jwtVerify } from 'jose';
import { esRolValido, type Rol, type UsuarioSesion } from '@construmax/domain';

export const COOKIE_SESION = 'construmax_sesion';
const EMISOR = 'construmax-api';
const AUDIENCIA = 'construmax-web';

export interface SesionVerificada {
  usuario: UsuarioSesion;
  expiraEn: string;
}

function clave(secret: string): Uint8Array {
  return new TextEncoder().encode(secret);
}

/**
 * Verifica el JWT HS256 emitido por la API. Devuelve `null` si el token no es
 * válido o si el secreto no está configurado (sin secreto no hay sesión).
 */
export async function verificarTokenWeb(token: string, secret: string | undefined): Promise<SesionVerificada | null> {
  if (!token || !secret || secret.length < 32) return null;
  try {
    const { payload } = await jwtVerify(token, clave(secret), {
      issuer: EMISOR,
      audience: AUDIENCIA,
      algorithms: ['HS256'],
    });
    const id = Number(payload.sub);
    const { email, nombre, rol } = payload as Record<string, unknown>;
    if (!Number.isInteger(id) || typeof email !== 'string' || typeof nombre !== 'string' || !esRolValido(rol)) {
      return null;
    }
    const expiraEn =
      typeof payload.exp === 'number' ? new Date(payload.exp * 1000).toISOString() : new Date().toISOString();
    return {
      usuario: { id, email, nombre, rol: rol as Rol },
      expiraEn,
    };
  } catch {
    return null;
  }
}
