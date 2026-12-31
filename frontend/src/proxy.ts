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

interface LiveAuthStatus {
  authenticated: boolean;
  role: string | null;
  needsSetup: boolean;
}

const AUTH_STATUS_TIMEOUT_MS = 3000;

function getInternalApiBase(): string {
  const configured = process.env.INTERNAL_API_URL?.trim();
  if (configured) {
    return configured.replace(/\/+$/, '');
  }
  return 'http://api:8000';
}

/**
 * Verifies the session cookie live against the backend API so stale/orphan JWTs
 * (deleted user, pending/disabled account, revoked session, pre-migration cookie)
 * are always rejected and fail closed.
 */
async function checkLiveSession(sessionCookie: string): Promise<LiveAuthStatus | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), AUTH_STATUS_TIMEOUT_MS);
  try {
    const res = await fetch(`${getInternalApiBase()}/api/v1/auth/status`, {
      method: 'GET',
      headers: {
        cookie: `pdfpack_session=${sessionCookie}`,
        accept: 'application/json',
      },
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!res.ok) {
      return null;
    }
    const data = (await res.json()) as Partial<LiveAuthStatus>;
    if (data.authenticated !== true) {
      return {
        authenticated: false,
        role: null,
        needsSetup: Boolean(data.needsSetup),
      };
    }
    return {
      authenticated: true,
      role: typeof data.role === 'string' ? data.role : null,
      needsSetup: Boolean(data.needsSetup),
    };
  } catch (err) {
    console.error('[proxy] Live auth status verification failed; failing closed.', err);
    return null;
  } finally {
    clearTimeout(timer);
  }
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
  const tokenPayload = sessionCookie
    ? await verifySessionToken(sessionCookie, jwtSecret, jwtPreviousSecret)
    : null;
  const liveStatus = sessionCookie && tokenPayload
    ? await checkLiveSession(sessionCookie)
    : null;
  const isSessionValid = Boolean(tokenPayload && liveStatus?.authenticated === true);

  // 3. Handling for /login (serves both first-run setup and sign-in)
  if (pathname === '/login') {
    if (isSessionValid) {
      const safeFrom = sanitizeReturnUrl(request.nextUrl.searchParams.get('from'));
      const redirectUrl = new URL(safeFrom, request.url);
      return applyNoStore(NextResponse.redirect(redirectUrl));
    }
    const response = NextResponse.next();
    if (sessionCookie) {
      response.cookies.delete('pdfpack_session');
    }
    return applyNoStore(response);
  }

  // 4. Handling for /setup alias -> route to /login (which shows setup when needsSetup=true)
  if (pathname === '/setup') {
    if (isSessionValid) {
      return applyNoStore(NextResponse.redirect(new URL('/', request.url)));
    }
    const response = NextResponse.redirect(new URL('/login', request.url));
    if (sessionCookie) {
      response.cookies.delete('pdfpack_session');
    }
    return applyNoStore(response);
  }

  // 5. All other protected pages and API routes
  if (!isSessionValid) {
    if (pathname.startsWith('/api/')) {
      const response = NextResponse.json(
        { detail: 'Authentication required. Please sign in.' },
        { status: 401 }
      );
      if (sessionCookie) {
        response.cookies.delete('pdfpack_session');
      }
      return applyNoStore(response);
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

  // 6. Server-side admin gate for /admin UI route using live DB role
  if (pathname.startsWith('/admin') && String(liveStatus?.role || '').toLowerCase() !== 'admin') {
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
