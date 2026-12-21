import { NextResponse } from 'next/server';
import { COOKIE_SESION } from '@/lib/jwt-web';

export const dynamic = 'force-dynamic';

function urlApi(): string {
  return (process.env.API_URL ?? 'http://localhost:4000').replace(/\/+$/, '');
}

/** Inicia sesión contra la API y guarda el JWT en una cookie httpOnly. */
export async function POST(request: Request) {
  let cuerpo: unknown;
  try {
    cuerpo = await request.json();
  } catch {
    return NextResponse.json(
      { error: { codigo: 'JSON_INVALIDO', mensaje: 'El cuerpo de la solicitud no es un JSON válido.' } },
      { status: 422 },
    );
  }

  let respuesta: Response;
  try {
    respuesta = await fetch(`${urlApi()}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(cuerpo),
      cache: 'no-store',
    });
  } catch {
    return NextResponse.json(
      {
        error: {
          codigo: 'API_NO_DISPONIBLE',
          mensaje: 'El servicio de CONSTRUMAX no está disponible en este momento. Intente nuevamente en unos segundos.',
        },
      },
      { status: 502 },
    );
  }

  const datos = (await respuesta.json().catch(() => null)) as
    | { token?: string; expiraEn?: string; usuario?: unknown; error?: unknown }
    | null;

  if (!respuesta.ok) {
    return NextResponse.json(
      datos ?? { error: { codigo: 'ERROR_INTERNO', mensaje: 'No se pudo iniciar sesión.' } },
      { status: respuesta.status },
    );
  }

  if (!datos || typeof datos.token !== 'string' || datos.token.trim() === '') {
    return NextResponse.json(
      {
        error: {
          codigo: 'RESPUESTA_API_INVALIDA',
          mensaje: 'El servicio de CONSTRUMAX devolvió una respuesta inesperada al iniciar sesión.',
        },
      },
      { status: 502 },
    );
  }

  const expiraMs = datos.expiraEn ? new Date(datos.expiraEn).getTime() - Date.now() : 8 * 60 * 60 * 1000;
  const maxAge = Number.isFinite(expiraMs) ? Math.max(60, Math.floor(expiraMs / 1000)) : 8 * 60 * 60;
  const produccion = process.env.NODE_ENV === 'production';
  const secure = process.env.COOKIE_SECURE ? process.env.COOKIE_SECURE === 'true' : produccion;

  const salida = NextResponse.json({ usuario: datos.usuario, expiraEn: datos.expiraEn });
  salida.cookies.set({
    name: COOKIE_SESION,
    value: datos.token,
    httpOnly: true,
    sameSite: 'lax',
    secure,
    path: '/',
    maxAge,
  });
  return salida;
}
