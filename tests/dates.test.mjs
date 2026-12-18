import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dateInZone, addDays, lastNDates } from '../src/lib/dates.js';
import { fetchMetaInsights } from '../src/lib/meta.js';
import { filterLeadsByDays } from '../src/lib/leads.js';

// "The last N days" is N calendar dates ending today, counted the same way for spend
// and for leads (Karl, 2026-12-18). Before this, spend was asked for on the UTC date and
// covered N + 1 dates, while leads used Sydney dates with no end.

const at = (iso) => new Date(iso);

test('lastNDates: N days is N dates, today included', () => {
  // 18 Dec 22:30 UTC is 19 Dec 09:30 in Sydney.
  assert.deepEqual(lastNDates(3, { timeZone: 'Australia/Sydney', now: at('2026-12-18T22:30:00Z') }), {
    since: '2026-12-17',
    until: '2026-12-19',
  });
  assert.deepEqual(lastNDates(1, { timeZone: 'Australia/Sydney', now: at('2026-12-18T22:30:00Z') }), {
    since: '2026-12-19',
    until: '2026-12-19',
  });
  const month = lastNDates(30, { timeZone: 'Australia/Sydney', now: at('2026-12-18T22:30:00Z') });
  assert.equal(month.until, '2026-12-19');
  assert.equal(month.since, '2026-11-20'); // 30 dates: 20 Nov to 19 Dec
});

test('lastNDates: today is the ad account\'s own date, as Meta cuts its days', () => {
  // 13:30 UTC on 18 Dec: 00:30 on the 19th in Sydney, 23:30 on the 18th in Brisbane.
  const now = at('2026-12-18T13:30:00Z');
  assert.equal(lastNDates(3, { timeZone: 'Australia/Sydney', now }).until, '2026-12-19');
  assert.equal(lastNDates(3, { timeZone: 'Australia/Melbourne', now }).until, '2026-12-19');
  assert.equal(lastNDates(3, { timeZone: 'Australia/Brisbane', now }).until, '2026-12-18');
  // 11:30 UTC on 18 Dec: 22:30 on the 18th in Sydney, 00:30 on the 19th in Auckland.
  const earlier = at('2026-12-18T11:30:00Z');
  assert.equal(lastNDates(3, { timeZone: 'Australia/Sydney', now: earlier }).until, '2026-12-18');
  assert.equal(lastNDates(3, { timeZone: 'Pacific/Auckland', now: earlier }).until, '2026-12-19');
});

test('lastNDates: the morning in Australia is already today, not the UTC date', () => {
  // 08:00 in Sydney on 19 Dec is 21:00 UTC on the 18th. The old code stopped at the 18th.
  const r = lastNDates(7, { timeZone: 'Australia/Sydney', now: at('2026-12-18T21:00:00Z') });
  assert.deepEqual(r, { since: '2026-12-13', until: '2026-12-19' });
});

test('lastNDates: month ends, year ends and daylight saving do not shift a date', () => {
  assert.deepEqual(lastNDates(3, { timeZone: 'Australia/Sydney', now: at('2027-01-01T00:30:00Z') }), {
    since: '2026-12-30',
    until: '2027-01-01',
  });
  // Daylight saving ends in Sydney on Sunday 4 April 2027.
  assert.deepEqual(lastNDates(7, { timeZone: 'Australia/Sydney', now: at('2027-04-06T02:00:00Z') }), {
    since: '2027-03-31',
    until: '2027-04-06',
  });
});

test('lastNDates: no timezone, or one that is not a timezone, means Sydney', () => {
  const now = at('2026-12-18T22:30:00Z');
  assert.equal(lastNDates(3, { now }).until, '2026-12-19');
  assert.equal(lastNDates(3, { timeZone: 'Not/AZone', now }).until, '2026-12-19');
  assert.equal(lastNDates(3, { timeZone: '', now }).until, '2026-12-19');
});

test('lastNDates: a day count that is missing or below 1 is one day', () => {
  const now = at('2026-12-18T22:30:00Z');
  for (const bad of [0, -5, undefined, null, 'x']) {
    assert.deepEqual(lastNDates(bad, { now }), { since: '2026-12-19', until: '2026-12-19' });
  }
});

test('addDays and dateInZone', () => {
  assert.equal(addDays('2026-03-01', -1), '2026-02-28');
  assert.equal(addDays('2028-03-01', -1), '2028-02-29');
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(dateInZone('Australia/Brisbane', at('2026-12-18T13:30:00Z')), '2026-12-18');
});

// ---------- The two places that use it ----------

process.env.META_ACCESS_TOKEN = 'test-token';

function stubFetch() {
  const calls = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    return { ok: true, json: async () => ({ data: [] }), text: async () => '' };
  };
  return { calls, restore: () => (globalThis.fetch = real) };
}

function askedRange(call) {
  const m = decodeURIComponent(call).match(/time_range=(\{[^}]*\})/);
  return m ? JSON.parse(m[1]) : null;
}

test('spend: Meta is asked for N dates ending on the account\'s own today', async () => {
  const stub = stubFetch();
  try {
    await fetchMetaInsights('act_dates_brisbane', 3, { timeZone: 'Australia/Brisbane' });
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Australia/Brisbane' });
    const start = new Date(`${today}T00:00:00Z`);
    start.setUTCDate(start.getUTCDate() - 2);
    assert.ok(stub.calls.length > 0);
    for (const call of stub.calls) {
      assert.deepEqual(askedRange(call), { since: start.toISOString().slice(0, 10), until: today });
    }
  } finally {
    stub.restore();
  }
});

test('spend: explicit from and to dates are sent as given', async () => {
  const stub = stubFetch();
  try {
    await fetchMetaInsights('act_dates_custom', 30, { since: '2026-12-01', until: '2026-12-07', timeZone: 'Pacific/Auckland' });
    for (const call of stub.calls) {
      assert.deepEqual(askedRange(call), { since: '2026-12-01', until: '2026-12-07' });
    }
  } finally {
    stub.restore();
  }
});

test('leads: the last N days keeps N Sydney dates, today included', () => {
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Australia/Sydney' });
  const back = (n) => addDays(today, -n);
  const leads = [0, 1, 2, 3, 4].map((n) => ({ createdDate: back(n) }));
  assert.deepEqual(filterLeadsByDays(leads, 3).map((l) => l.createdDate), [back(0), back(1), back(2)]);
  assert.equal(filterLeadsByDays(leads, 1).length, 1);
  assert.equal(filterLeadsByDays(leads, 0).length, 5, 'no day count means no filter, as before');
});

test('leads: given the ad account\'s timezone, the window starts on the same date as its spend', async () => {
  for (const timeZone of ['Pacific/Auckland', 'Australia/Brisbane', 'Australia/Sydney', 'Australia/Melbourne']) {
    const stub = stubFetch();
    let spendSince;
    try {
      await fetchMetaInsights(`act_dates_same_${timeZone}`, 3, { timeZone });
      spendSince = askedRange(stub.calls[0]).since;
    } finally {
      stub.restore();
    }
    const leads = [-1, 0, 1].map((n) => ({ createdDate: addDays(spendSince, n) }));
    assert.deepEqual(
      filterLeadsByDays(leads, 3, timeZone).map((l) => l.createdDate),
      [spendSince, addDays(spendSince, 1)],
      timeZone
    );
  }
});

test('leads: a mixed list is windowed per client, by a function that names each lead\'s timezone', () => {
  const zones = { nz: 'Pacific/Auckland', qld: 'Australia/Brisbane' };
  const since = { nz: lastNDates(3, { timeZone: zones.nz }).since, qld: lastNDates(3, { timeZone: zones.qld }).since };
  const leads = ['nz', 'qld'].flatMap((slug) => [-1, 0].map((n) => ({ clientSlug: slug, createdDate: addDays(since[slug], n) })));
  const kept = filterLeadsByDays(leads, 3, (l) => zones[l.clientSlug]);
  assert.deepEqual(kept, [
    { clientSlug: 'nz', createdDate: since.nz },
    { clientSlug: 'qld', createdDate: since.qld },
  ]);
  // A client with no timezone on file is counted in Sydney.
  const sydney = lastNDates(3).since;
  assert.equal(filterLeadsByDays([{ clientSlug: 'x', createdDate: sydney }, { clientSlug: 'x', createdDate: addDays(sydney, -1) }], 3, () => undefined).length, 1);
});
