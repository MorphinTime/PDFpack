import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { verifySessionToken } from './lib/auth-token';

const PUBLIC_PATHS = new Set([
  '/api/health',
  '/healthz',
  '/robots.txt',
  '/sitemap.xml',
  '/.well-known/security.txt',
]);

function sanitizeReturnUrl(from: string | null): string {
  if (!from) return '/';
  if (!/^\/(?![/\\])/.test(from)) return '/';
  if (from.includes('\\') || /[\x00-\x1f\x7f]/.test(from)) return '/';
  if (from.startsWith('/login')) return '/';
  return from;
}

function applyNoStore(response: NextResponse): NextResponse {
  response.headers.set('Cache-Control', 'private, no-store');
  return response;
}

export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;

  // 1. Permit public health checks and standard metadata by exact path
  if (PUBLIC_PATHS.has(pathname)) {
    return NextResponse.next();
  }

  // 2. Allow when REQUIRE_AUTH is explicitly disabled
  if (process.env.REQUIRE_AUTH === 'false') {
    return applyNoStore(NextResponse.next());
  }

  const jwtSecret = process.env.JWT_SECRET || '';
  const jwtPreviousSecret = process.env.JWT_PREVIOUS_SECRET || null;

  // Fail closed when auth is required but JWT_SECRET is missing
  if (!jwtSecret) {
    console.error('[proxy] JWT_SECRET is not configured; denying access.');
    return applyNoStore(
      NextResponse.json(
        { detail: 'Server authentication is not configured.' },
        { status: 503 }
      )
    );
  }

  const sessionCookie = request.cookies.get('pdfpack_session')?.value;
  const isSessionValid = sessionCookie
    ? await verifySessionToken(sessionCookie, jwtSecret, jwtPreviousSecret)
    : null;

  // 3. Handling for /login
  if (pathname === '/login') {
    if (isSessionValid) {
      const safeFrom = sanitizeReturnUrl(request.nextUrl.searchParams.get('from'));
      const redirectUrl = new URL(safeFrom, request.url);
      return applyNoStore(NextResponse.redirect(redirectUrl));
    }
    return applyNoStore(NextResponse.next());
  }

  // 4. All other protected pages
  if (!isSessionValid) {
    if (pathname.startsWith('/api/')) {
      return applyNoStore(
        NextResponse.json(
          { detail: 'Authentication required. Please sign in.' },
          { status: 401 }
        )
      );
    }

    const loginUrl = new URL('/login', request.url);
    if (pathname !== '/') {
      loginUrl.searchParams.set('from', `${pathname}${search}`);
    }

    const response = NextResponse.redirect(loginUrl);
    if (sessionCookie) {
      response.cookies.delete('pdfpack_session');
    }
    return applyNoStore(response);
  }

  // 5. Server-side admin gate for /admin UI route
  if (pathname.startsWith('/admin') && String(isSessionValid.role || '').toLowerCase() !== 'admin') {
    return applyNoStore(NextResponse.redirect(new URL('/', request.url)));
  }

  return applyNoStore(NextResponse.next());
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
    '/((?!_next/static|_next/image|favicon.ico|site.webmanifest|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|css|js|woff2|webmanifest)$).*)',
  ],
};
