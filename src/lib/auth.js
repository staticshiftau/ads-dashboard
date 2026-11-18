/**
 * Shared team password for the dashboard.
 *
 * Pure functions with no imports, so they run in the proxy, in route handlers and
 * under `node --test`. Uses Web Crypto (globalThis.crypto.subtle).
 *
 * The cookie is `v1.{issuedAt}.{HMAC-SHA256(key = password, message = "v1." + issuedAt)}`.
 * It never holds the password. It stops working after 30 days, or as soon as the
 * DASHBOARD_PASSWORD env var changes. A password that is missing or too short means
 * the dashboard is shut, never open (fails closed).
 */

export const COOKIE_NAME = 'ss_dash_session';
export const MAX_AGE_SECONDS = 30 * 24 * 60 * 60;
export const MIN_PASSWORD_LENGTH = 12;

const VERSION = 'v1';
const encoder = new TextEncoder();

export function passwordConfigured(password) {
  return typeof password === 'string' && password.length >= MIN_PASSWORD_LENGTH;
}

async function hmacHex(key, message) {
  const cryptoKey = await globalThis.crypto.subtle.importKey(
    'raw',
    encoder.encode(key),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await globalThis.crypto.subtle.sign('HMAC', cryptoKey, encoder.encode(message));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Constant-time string compare. Both inputs are fixed-length hex here. */
function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function createToken(password, nowMs = Date.now()) {
  const issuedAt = Math.floor(nowMs / 1000);
  return `${VERSION}.${issuedAt}.${await hmacHex(password, `${VERSION}.${issuedAt}`)}`;
}

export async function verifyToken(token, password, nowMs = Date.now()) {
  if (!passwordConfigured(password)) return false;
  if (typeof token !== 'string') return false;
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== VERSION || !/^\d+$/.test(parts[1])) return false;
  const issuedAt = Number(parts[1]);
  const now = Math.floor(nowMs / 1000);
  // Allow a minute of clock skew, but no tokens from the future and none past 30 days.
  if (issuedAt > now + 60 || now - issuedAt > MAX_AGE_SECONDS) return false;
  const expected = await hmacHex(password, `${VERSION}.${issuedAt}`);
  return safeEqual(parts[2], expected);
}

/** Compare a typed password with the real one without leaking timing. */
export async function checkPassword(input, password) {
  if (!passwordConfigured(password) || typeof input !== 'string' || input === '') return false;
  const [a, b] = await Promise.all([
    hmacHex('ss-dash-compare', input),
    hmacHex('ss-dash-compare', password),
  ]);
  return safeEqual(a, b);
}

/**
 * Where to send someone after they sign in. Only a path on this site, never
 * another site (`//evil.com`, `/\evil.com`, encoded forms), never the login page.
 */
export function safeNext(next, origin) {
  if (typeof next !== 'string' || !/^\/(?![/\\])/.test(next)) return '/';
  let decoded;
  try {
    decoded = decodeURIComponent(next);
  } catch {
    return '/';
  }
  if (/^\/[/\\]/.test(decoded) || decoded.includes('\\')) return '/';
  let url;
  try {
    url = new URL(next, origin);
  } catch {
    return '/';
  }
  if (url.origin !== new URL(origin).origin) return '/';
  if (url.pathname === '/login' || url.pathname === '/api/login') return '/';
  return `${url.pathname}${url.search}`;
}

/**
 * Health-check token: lets the n8n "Dashboard Health Check" workflow call
 * /api/health without a browser session. A separate secret from the team
 * password (HEALTH_CHECK_TOKEN), sent as `Authorization: Bearer <token>`, and
 * honoured by the proxy for /api/health only. Missing or short means no token
 * access at all (fails closed).
 */
export const MIN_SERVICE_TOKEN_LENGTH = 32;

export function serviceTokenConfigured(token) {
  return typeof token === 'string' && token.length >= MIN_SERVICE_TOKEN_LENGTH;
}

export async function checkServiceToken(authorizationHeader, token) {
  if (!serviceTokenConfigured(token) || typeof authorizationHeader !== 'string') return false;
  const match = /^Bearer (.+)$/i.exec(authorizationHeader);
  if (!match) return false;
  const [a, b] = await Promise.all([
    hmacHex('ss-dash-compare', match[1]),
    hmacHex('ss-dash-compare', token),
  ]);
  return safeEqual(a, b);
}
