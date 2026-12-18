import { SignJWT, jwtVerify } from 'jose';
import { esRolValido, type Rol, type UsuarioSesion } from '@construmax/domain';

const EMISOR = 'construmax-api';
const AUDIENCIA = 'construmax-web';

function clave(secret: string): Uint8Array {
  return new TextEncoder().encode(secret);
}

export async function firmarToken(
  usuario: UsuarioSesion,
  secret: string,
  ttlMinutos: number,
): Promise<{ token: string; expiraEn: string }> {
  const expira = new Date(Date.now() + ttlMinutos * 60_000);
  const token = await new SignJWT({ email: usuario.email, nombre: usuario.nombre, rol: usuario.rol })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(String(usuario.id))
    .setIssuer(EMISOR)
    .setAudience(AUDIENCIA)
    .setIssuedAt()
    .setExpirationTime(Math.floor(expira.getTime() / 1000))
    .sign(clave(secret));
  return { token, expiraEn: expira.toISOString() };
}

export interface TokenVerificado {
  id: number;
  email: string;
  nombre: string;
  rol: Rol;
}

export async function verificarToken(token: string, secret: string): Promise<TokenVerificado | null> {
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
    return { id, email, nombre, rol };
  } catch {
    return null;
  }
}
