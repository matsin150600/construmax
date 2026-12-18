import { cookies } from 'next/headers';
import { COOKIE_SESION, verificarTokenWeb, type SesionVerificada } from './jwt-web';

export interface SesionServidor extends SesionVerificada {
  token: string;
}

/** Obtiene la sesión vigente a partir de la cookie httpOnly. */
export async function obtenerSesion(): Promise<SesionServidor | null> {
  const almacen = await cookies();
  const token = almacen.get(COOKIE_SESION)?.value;
  if (!token) return null;
  const verificada = await verificarTokenWeb(token, process.env.JWT_SECRET);
  if (!verificada) return null;
  return { ...verificada, token };
}
