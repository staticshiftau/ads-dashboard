import { NextResponse } from 'next/server';
import {
  COOKIE_NAME,
  MAX_AGE_SECONDS,
  checkPassword,
  createToken,
  passwordConfigured,
  safeNext,
} from '@/lib/auth';

export const dynamic = 'force-dynamic';

/**
 * The login form posts here (plain HTML form, works without JavaScript).
 * Right password: set the session cookie and go to `next`.
 * Wrong password: short delay, back to /login with an error. Nothing is set.
 */
export async function POST(request) {
  const password = process.env.DASHBOARD_PASSWORD;
  if (!passwordConfigured(password)) {
    return NextResponse.json({ error: 'Dashboard password not set' }, { status: 503 });
  }

  let typed = '';
  let next = '/';
  try {
    const form = await request.formData();
    typed = String(form.get('password') || '');
    next = String(form.get('next') || '/');
  } catch {
    // Not a form post: treat as a wrong password.
  }

  const origin = new URL(request.url).origin;
  const target = safeNext(next, origin);

  if (!(await checkPassword(typed, password))) {
    await new Promise((r) => setTimeout(r, 600));
    const back = new URL('/login', request.url);
    back.searchParams.set('error', '1');
    if (target !== '/') back.searchParams.set('next', target);
    return NextResponse.redirect(back, 303);
  }

  const res = NextResponse.redirect(new URL(target, request.url), 303);
  res.cookies.set(COOKIE_NAME, await createToken(password), {
    httpOnly: true,
    secure: true,
    sameSite: 'lax',
    path: '/',
    maxAge: MAX_AGE_SECONDS,
  });
  return res;
}
