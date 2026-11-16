import { NextResponse } from 'next/server';
import { COOKIE_NAME } from '@/lib/auth';

export const dynamic = 'force-dynamic';

/** Sign out. POST only, so another site cannot sign the team out with a link. */
export async function POST(request) {
  const res = NextResponse.redirect(new URL('/login', request.url), 303);
  res.cookies.set(COOKIE_NAME, '', {
    httpOnly: true,
    secure: true,
    sameSite: 'lax',
    path: '/',
    maxAge: 0,
  });
  return res;
}
