import { NextResponse } from 'next/server';
import { COOKIE_SESION } from '@/lib/jwt-web';

export const dynamic = 'force-dynamic';

/** Cierra la sesión eliminando la cookie httpOnly. */
export async function POST() {
  const salida = NextResponse.json({ ok: true });
  salida.cookies.set({
    name: COOKIE_SESION,
    value: '',
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.COOKIE_SECURE ? process.env.COOKIE_SECURE === 'true' : process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 0,
  });
  return salida;
}
