import { NextResponse } from 'next/server';
import { COOKIE_NAME, checkServiceToken, passwordConfigured, verifyToken } from './lib/auth';

/**
 * Every page and every /api route needs the team password (Slice 1, AC1 to AC4).
 *
 * - No DASHBOARD_PASSWORD (or under 12 characters): pages say so, /api returns 503.
 *   The site is shut, never open.
 * - No valid session: pages go to /login, /api returns 401 with no data.
 *
 * Only /login and /api/login are open, plus static assets (see the matcher).
 * /api/health also accepts `Authorization: Bearer {HEALTH_CHECK_TOKEN}` for n8n.
 */

const OPEN_PATHS = new Set(['/login', '/api/login']);
const HEALTH_PATH = '/api/health';

const NOT_SET_HTML = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="robots" content="noindex"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Dashboard locked</title></head><body style="font-family:system-ui,sans-serif;background:#0b0d12;color:#e6e8ee;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0;padding:16px"><div style="max-width:420px"><h1 style="font-size:18px">Dashboard password not set</h1><p style="font-size:14px;line-height:1.5;color:#9aa1b1">Add DASHBOARD_PASSWORD (12 characters or more) in Vercel under Settings, Environment Variables, then redeploy.</p></div></body></html>`;

export async function proxy(request) {
  const { pathname, search } = request.nextUrl;
  const isApi = pathname.startsWith('/api/');
  const password = process.env.DASHBOARD_PASSWORD;

  if (!passwordConfigured(password)) {
    if (isApi) {
      return NextResponse.json({ error: 'Dashboard password not set' }, { status: 503 });
    }
    return new NextResponse(NOT_SET_HTML, {
      status: 503,
      headers: { 'Content-Type': 'text/html; charset=utf-8' },
    });
  }

  if (OPEN_PATHS.has(pathname)) return NextResponse.next();

  // The n8n health check has no browser session. It sends its own token, which
  // opens /api/health and nothing else.
  if (
    pathname === HEALTH_PATH &&
    (await checkServiceToken(request.headers.get('authorization'), process.env.HEALTH_CHECK_TOKEN))
  ) {
    return NextResponse.next();
  }

  const token = request.cookies.get(COOKIE_NAME)?.value;
  if (await verifyToken(token, password)) return NextResponse.next();

  if (isApi) {
    return NextResponse.json({ error: 'Sign in required' }, { status: 401 });
  }
  const login = new URL('/login', request.url);
  if (pathname !== '/') login.searchParams.set('next', `${pathname}${search}`);
  return NextResponse.redirect(login);
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
