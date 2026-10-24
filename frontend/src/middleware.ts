import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { verifySessionToken } from './lib/auth-token';

const JWT_SECRET =
  process.env.JWT_SECRET ||
  'CHANGE_ME_IN_PRODUCTION_MIN_64_CHAR_HEX_RANDOM_SECRET_KEY_HERE_123456';

export async function middleware(request: NextRequest) {
  const { pathname, search } = request.nextUrl;

  // 1. Always permit internal container health checks and diagnostics
  const userAgent = request.headers.get('user-agent') || '';
  if (
    pathname === '/api/health' ||
    pathname === '/healthz' ||
    userAgent.startsWith('Wget')
  ) {
    return NextResponse.next();
  }

  // 2. Allow if REQUIRE_AUTH is explicitly disabled
  if (process.env.REQUIRE_AUTH === 'false') {
    return NextResponse.next();
  }

  const sessionCookie = request.cookies.get('pdfpack_session')?.value;
  const isSessionValid = sessionCookie
    ? await verifySessionToken(sessionCookie, JWT_SECRET)
    : null;

  // 3. Handling for the /login page
  if (pathname === '/login') {
    // If the user already has a valid session, redirect them to workstation home
    if (isSessionValid) {
      const from = request.nextUrl.searchParams.get('from') || '/';
      const redirectUrl = new URL(from.startsWith('/') ? from : '/', request.url);
      return NextResponse.redirect(redirectUrl);
    }
    return NextResponse.next();
  }

  // 4. For all other protected application pages:
  if (!isSessionValid) {
    // If it's an API route under Next.js (not login)
    if (pathname.startsWith('/api/')) {
      return NextResponse.json(
        { detail: 'Authentication required. Please unlock the workstation.' },
        { status: 401 }
      );
    }

    // Redirect to /login with target return URL
    const loginUrl = new URL('/login', request.url);
    if (pathname !== '/') {
      loginUrl.searchParams.set('from', `${pathname}${search}`);
    }

    const response = NextResponse.redirect(loginUrl);
    // Clean up any stale/invalid cookie
    if (sessionCookie) {
      response.cookies.delete('pdfpack_session');
    }
    return response;
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    /*
     * Match all request paths except:
     * - _next/static (static JS/CSS chunks)
     * - _next/image (image optimization files)
     * - favicon.ico (favicon file)
     * - static asset extensions (.svg, .png, .jpg, etc.)
     */
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|css|js)$).*)',
  ],
};
