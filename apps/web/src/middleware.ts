import { NextResponse, type NextRequest } from 'next/server';
import { COOKIE_SESION, verificarTokenWeb } from './lib/jwt-web';

/**
 * Protege las rutas operativas: sin sesión válida se redirige a /login.
 * /login, /demo y las rutas de API quedan fuera del middleware.
 */
export async function middleware(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const token = request.cookies.get(COOKIE_SESION)?.value;
  const sesion = token ? await verificarTokenWeb(token, process.env.JWT_SECRET) : null;

  if (pathname === '/login') {
    if (sesion) {
      const url = request.nextUrl.clone();
      url.pathname = '/';
      url.search = '';
      return NextResponse.redirect(url);
    }
    return NextResponse.next();
  }

  if (!sesion) {
    const url = request.nextUrl.clone();
    url.pathname = '/login';
    url.search = '';
    if (pathname !== '/') url.searchParams.set('next', `${pathname}${search}`);
    return NextResponse.redirect(url);
  }

  return NextResponse.next();
}

export const config = {
  matcher: ['/((?!api|demo|_next/static|_next/image|favicon.ico|icon.svg|robots.txt).*)'],
};
