import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { verifySessionToken } from './lib/auth-token';

const JWT_SECRET = process.env.JWT_SECRET || '';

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

export async function middleware(request: NextRequest) {
  const { pathname, search } = request.nextUrl;

  // 1. Strictly permit public container health checks and standard metadata by exact path
  if (PUBLIC_PATHS.has(pathname)) {
    return NextResponse.next();
  }

  // 2. Allow if REQUIRE_AUTH is explicitly disabled
  if (process.env.REQUIRE_AUTH === 'false') {
    return applyNoStore(NextResponse.next());
  }

  // Fail closed when auth is required but JWT_SECRET is not configured
  if (!JWT_SECRET) {
    console.error('[middleware] JWT_SECRET is not configured; denying access.');
    return applyNoStore(
      NextResponse.json(
        { detail: 'Server authentication is not configured.' },
        { status: 503 }
      )
    );
  }

  const sessionCookie = request.cookies.get('pdfpack_session')?.value;
  const isSessionValid = sessionCookie
    ? await verifySessionToken(sessionCookie, JWT_SECRET)
    : null;

  // 3. Handling for the /login page
  if (pathname === '/login') {
    // If the user already has a valid session, redirect them to workstation home
    if (isSessionValid) {
      const safeFrom = sanitizeReturnUrl(request.nextUrl.searchParams.get('from'));
      const redirectUrl = new URL(safeFrom, request.url);
      return applyNoStore(NextResponse.redirect(redirectUrl));
    }
    return applyNoStore(NextResponse.next());
  }

  // 4. For all other protected application pages:
  if (!isSessionValid) {
    // If it's an API route under Next.js (not login)
    if (pathname.startsWith('/api/')) {
      return applyNoStore(
        NextResponse.json(
          { detail: 'Authentication required. Please sign in.' },
          { status: 401 }
        )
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
    return applyNoStore(response);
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
