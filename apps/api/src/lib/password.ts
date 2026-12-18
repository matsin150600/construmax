import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

const N = 16_384;
const R = 8;
const P = 1;
const KEYLEN = 64;
const PREFIJO = 'scrypt';

/** Devuelve `scrypt$<salHex>$<claveHex>` con sal aleatoria de 16 bytes. */
export function hashPassword(password: string): string {
  const sal = randomBytes(16);
  const derivada = scryptSync(password, sal, KEYLEN, { N, r: R, p: P });
  return `${PREFIJO}$${sal.toString('hex')}$${derivada.toString('hex')}`;
}

/** Comparación en tiempo constante. Nunca lanza por formato inválido. */
export function verifyPassword(password: string, almacenado: string): boolean {
  try {
    const partes = almacenado.split('$');
    if (partes.length !== 3 || partes[0] !== PREFIJO) return false;
    const sal = Buffer.from(partes[1] ?? '', 'hex');
    const esperada = Buffer.from(partes[2] ?? '', 'hex');
    if (sal.length === 0 || esperada.length !== KEYLEN) return false;
    const derivada = scryptSync(password, sal, KEYLEN, { N, r: R, p: P });
    return timingSafeEqual(derivada, esperada);
  } catch {
    return false;
  }
}
