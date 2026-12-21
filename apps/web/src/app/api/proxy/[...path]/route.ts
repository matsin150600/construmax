import { NextResponse, type NextRequest } from 'next/server';
import { COOKIE_SESION, verificarTokenWeb } from '@/lib/jwt-web';

export const dynamic = 'force-dynamic';

function urlApi(): string {
  return (process.env.API_URL ?? 'http://localhost:4000').replace(/\/+$/, '');
}

function errorJson(codigo: string, mensaje: string, status: number) {
  return NextResponse.json({ error: { codigo, mensaje } }, { status });
}

function borrarCookie(respuesta: NextResponse) {
  respuesta.cookies.set({
    name: COOKIE_SESION,
    value: '',
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.COOKIE_SECURE ? process.env.COOKIE_SECURE === 'true' : process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 0,
  });
  return respuesta;
}

/**
 * Proxy autenticado hacia la API. El navegador nunca ve el JWT: viaja en una
 * cookie httpOnly y este handler lo reenvía como Bearer. La API sigue siendo
 * el único punto de escritura y quien aplica RBAC y validaciones.
 */
async function reenviar(request: NextRequest, contexto: { params: Promise<{ path: string[] }> }) {
  const token = request.cookies.get(COOKIE_SESION)?.value;
  if (!token || !(await verificarTokenWeb(token, process.env.JWT_SECRET))) {
    return borrarCookie(
      errorJson('NO_AUTENTICADO', 'Su sesión no es válida o expiró. Inicie sesión nuevamente.', 401),
    );
  }

  const { path } = await contexto.params;
  const destino = `${urlApi()}/api/${path.map(encodeURIComponent).join('/')}${request.nextUrl.search}`;
  const metodo = request.method.toUpperCase();
  const enviaCuerpo = !['GET', 'HEAD'].includes(metodo);
  const headers = new Headers({ authorization: `Bearer ${token}`, accept: 'application/json' });
  const contentType = request.headers.get('content-type');
  if (enviaCuerpo && contentType) headers.set('content-type', contentType);
  const idempotencyKey = request.headers.get('idempotency-key');
  if (idempotencyKey) headers.set('idempotency-key', idempotencyKey);

  let cuerpo: string | undefined;
  if (enviaCuerpo) {
    cuerpo = await request.text();
    if (!cuerpo) cuerpo = undefined;
  }

  let respuestaApi: Response;
  try {
    respuestaApi = await fetch(destino, {
      method: metodo,
      headers,
      body: cuerpo,
      cache: 'no-store',
      redirect: 'manual',
    });
  } catch {
    return errorJson(
      'API_NO_DISPONIBLE',
      'No se pudo contactar con el servicio de CONSTRUMAX. Verifique su conexión e intente nuevamente.',
      502,
    );
  }

  if (respuestaApi.status === 401) {
    return borrarCookie(
      errorJson('NO_AUTENTICADO', 'Su sesión no es válida o expiró. Inicie sesión nuevamente.', 401),
    );
  }

  const cuerpoRespuesta = await respuestaApi.arrayBuffer();
  const salida = new NextResponse(cuerpoRespuesta, { status: respuestaApi.status });
  const tipo = respuestaApi.headers.get('content-type');
  if (tipo) salida.headers.set('content-type', tipo);
  const replay = respuestaApi.headers.get('idempotent-replay');
  if (replay) salida.headers.set('Idempotent-Replay', replay);
  salida.headers.set('cache-control', 'no-store');
  return salida;
}

export const GET = reenviar;
export const POST = reenviar;
export const PUT = reenviar;
export const PATCH = reenviar;
export const DELETE = reenviar;
