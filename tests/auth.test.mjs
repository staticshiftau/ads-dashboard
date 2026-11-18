import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  passwordConfigured,
  createToken,
  verifyToken,
  checkPassword,
  safeNext,
  serviceTokenConfigured,
  checkServiceToken,
  MAX_AGE_SECONDS,
} from '../src/lib/auth.js';

const PW = 'correct horse battery staple';
const ORIGIN = 'https://ads-dashboard-ecru.vercel.app';

test('AC4: missing or short password is not configured', () => {
  assert.equal(passwordConfigured(undefined), false);
  assert.equal(passwordConfigured(''), false);
  assert.equal(passwordConfigured('short-pass1'), false); // 11 characters
  assert.equal(passwordConfigured('twelve-chars'), true);
});

test('AC3: a fresh token verifies', async () => {
  const token = await createToken(PW);
  assert.match(token, /^v1\.\d+\.[0-9a-f]{64}$/);
  assert.equal(await verifyToken(token, PW), true);
});

test('AC3: the token never contains the password', async () => {
  const token = await createToken(PW);
  assert.equal(token.includes(PW), false);
});

test('AC3: a tampered token fails', async () => {
  const token = await createToken(PW);
  const [v, iat, sig] = token.split('.');
  assert.equal(await verifyToken(`${v}.${Number(iat) + 1000}.${sig}`, PW), false);
  assert.equal(await verifyToken(`${v}.${iat}.${'0'.repeat(64)}`, PW), false);
  assert.equal(await verifyToken('garbage', PW), false);
  assert.equal(await verifyToken('', PW), false);
  assert.equal(await verifyToken(undefined, PW), false);
});

test('AC3: a token older than 30 days fails', async () => {
  const now = Date.now();
  const old = await createToken(PW, now - (MAX_AGE_SECONDS + 60) * 1000);
  assert.equal(await verifyToken(old, PW, now), false);
  const recent = await createToken(PW, now - (MAX_AGE_SECONDS - 60) * 1000);
  assert.equal(await verifyToken(recent, PW, now), true);
});

test('AC3: a token from the future fails', async () => {
  const now = Date.now();
  const future = await createToken(PW, now + 3600 * 1000);
  assert.equal(await verifyToken(future, PW, now), false);
});

test('AC3: a token signed with an old password fails after the password changes', async () => {
  const token = await createToken('the old team password');
  assert.equal(await verifyToken(token, PW), false);
});

test('AC4: no token verifies when the password is not configured', async () => {
  const token = await createToken(PW);
  assert.equal(await verifyToken(token, ''), false);
  assert.equal(await verifyToken(token, undefined), false);
});

test('AC2: password check', async () => {
  assert.equal(await checkPassword(PW, PW), true);
  assert.equal(await checkPassword('wrong', PW), false);
  assert.equal(await checkPassword('', PW), false);
  assert.equal(await checkPassword(PW, ''), false);
  assert.equal(await checkPassword(undefined, PW), false);
});

test('AC2: next keeps same-site paths', () => {
  assert.equal(safeNext('/client/nine-advisory', ORIGIN), '/client/nine-advisory');
  assert.equal(safeNext('/client/nine-advisory?days=7', ORIGIN), '/client/nine-advisory?days=7');
  assert.equal(safeNext('/', ORIGIN), '/');
});

test('AC2: next refuses other sites', () => {
  for (const bad of [
    'https://evil.com',
    '//evil.com',
    '/\\evil.com',
    '/%2F%2Fevil.com',
    '/%5Cevil.com',
    'javascript:alert(1)',
    '',
    null,
    undefined,
  ]) {
    assert.equal(safeNext(bad, ORIGIN), '/', `expected / for ${bad}`);
  }
});

test('AC2: next never sends someone back to the login page', () => {
  assert.equal(safeNext('/login', ORIGIN), '/');
  assert.equal(safeNext('/api/login', ORIGIN), '/');
});

const SVC = 'a'.repeat(64);

test('health token: missing or short token is not configured', () => {
  assert.equal(serviceTokenConfigured(undefined), false);
  assert.equal(serviceTokenConfigured(''), false);
  assert.equal(serviceTokenConfigured('a'.repeat(31)), false);
  assert.equal(serviceTokenConfigured('a'.repeat(32)), true);
});

test('health token: the right Bearer header passes', async () => {
  assert.equal(await checkServiceToken(`Bearer ${SVC}`, SVC), true);
  assert.equal(await checkServiceToken(`bearer ${SVC}`, SVC), true);
});

test('health token: wrong, bare, empty or missing header fails', async () => {
  assert.equal(await checkServiceToken(`Bearer ${'b'.repeat(64)}`, SVC), false);
  assert.equal(await checkServiceToken(SVC, SVC), false);
  assert.equal(await checkServiceToken('Bearer ', SVC), false);
  assert.equal(await checkServiceToken('', SVC), false);
  assert.equal(await checkServiceToken(null, SVC), false);
  assert.equal(await checkServiceToken(undefined, SVC), false);
});

test('health token: fails closed when the env var is missing or short', async () => {
  assert.equal(await checkServiceToken('Bearer ', ''), false);
  assert.equal(await checkServiceToken('Bearer undefined', undefined), false);
  assert.equal(await checkServiceToken('Bearer short', 'short'), false);
});

test('health token: the team password is not a health token', async () => {
  assert.equal(await checkServiceToken(`Bearer ${PW}`, SVC), false);
});
