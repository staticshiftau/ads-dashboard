import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { rowsToObjects } from '../src/lib/google.js';
import { isPickedUp, isTicked, parseCreatedDate, parseLead, readLeadRows } from '../src/lib/leads.js';

const fx = JSON.parse(readFileSync(new URL('./fixtures/leads-rows.json', import.meta.url), 'utf8'));
const H = fx.header;
const R = fx.rows;
const lead = (name) => parseLead(rowsToObjects([H, R[name]])[0]);

test('isTicked: only a tick (TRUE or yes) counts; outcomes like No Show do not', () => {
  for (const v of [null, undefined, '', '  ', 'FALSE', 'false', '0', 0, 'no', false,
    'No Show', 'Cancelled', 'NA (NO SHOW/CANCELLED DISCOVERY)', '12/11/2026']) {
    assert.equal(isTicked(v), false, `expected false for ${JSON.stringify(v)}`);
  }
  for (const v of ['TRUE', 'true', ' True ', 'yes', 'YES', true]) {
    assert.equal(isTicked(v), true, `expected true for ${JSON.stringify(v)}`);
  }
});

test('parseCreatedDate: ISO UTC is bucketed by the Sydney date', () => {
  assert.equal(parseCreatedDate('2026-10-26T10:52:42+0000'), '2026-10-26');
  // 20:28 UTC on 14 Nov is 07:28 on 15 Nov in Sydney
  assert.equal(parseCreatedDate('2026-11-14T20:28:37+0000'), '2026-11-15');
});

test('parseCreatedDate: "YYYY-MM-DD HH:MM AEST" rows (Ange tab) read as that date', () => {
  // "AEST" contains a T, which used to send these down the ISO path and break them.
  assert.equal(parseCreatedDate('2026-07-25 06:48 AEST'), '2026-07-25');
  assert.equal(parseCreatedDate('2026-08-11 23:40 AEST'), '2026-08-11');
});

test('parseCreatedDate: manual DD/MM/YYYY rows', () => {
  assert.equal(parseCreatedDate('09/03/2026 8:19 PM'), '2026-03-09');
  assert.equal(parseCreatedDate('1/2/2026'), '2026-02-01');
});

test('parseCreatedDate: date-only ISO passes through, junk is blank', () => {
  assert.equal(parseCreatedDate('2026-11-01'), '2026-11-01');
  assert.equal(parseCreatedDate('Test Person G'), '');
  assert.equal(parseCreatedDate(''), '');
  assert.equal(parseCreatedDate(null), '');
});

test('rowsToObjects: short rows are padded and blanks read as null', () => {
  const [obj] = rowsToObjects([H, R.isoFalseShort]);
  assert.equal(obj.pick_up, 'FALSE');
  assert.equal(obj.discovery, null);
  assert.equal(obj.sales_call, null);
  assert.equal(obj.question_2, null);
});

test('rowsToObjects: a blank never overwrites a value under a duplicate header', () => {
  const objs = rowsToObjects([
    ['a', 'note', 'note'],
    ['1', 'first', ''],
    ['2', '', 'second'],
  ]);
  assert.equal(objs[0].note, 'first');
  assert.equal(objs[1].note, 'second');
});

test('parseLead: TRUE pick-up and sales call count; any pick-up text is an SDR status (old meaning kept)', () => {
  const l = lead('isoBookedTrue');
  assert.equal(l.pickedUp, true);
  assert.equal(l.strategyCall, true);
  assert.equal(l.meetingBooked, true);
  assert.equal(l.qualifiedMeeting, true);
  assert.equal(l.pickUpStatus, 'TRUE');
});

test('parseLead: FALSE pick-up means not picked up yet; missing cells are false', () => {
  // Karl, 2026-11-19: FALSE meant "not picked up", now written as "No pickup yet".
  const l = lead('isoFalseShort');
  assert.equal(l.pickedUp, false);
  assert.equal(l.pickUpStatus, 'FALSE');
  assert.equal(l.strategyCall, false);
  assert.equal(l.closed, false);
  assert.equal(l.meetingBooked, false);
});

test('parseLead: a named pick-up status is kept (SDR booking)', () => {
  const l = lead('namedStatus');
  assert.equal(l.pickUpStatus, 'Follow up');
  assert.equal(l.pickedUp, true);
  assert.equal(l.meetingBooked, true);
  assert.equal(l.qualifiedMeeting, true);
});

test('parseLead: unqualified booking is booked but not a qualified meeting', () => {
  const l = lead('unqualified');
  assert.equal(l.meetingBooked, true);
  assert.equal(l.qualified, false);
  assert.equal(l.qualifiedMeeting, false);
});

test('parseLead: FALSE, No Show and Cancelled in sales_call and close are not calls or closes', () => {
  for (const v of ['FALSE', 'No Show', 'Cancelled', 'NA (NO SHOW/CANCELLED DISCOVERY)']) {
    const l = parseLead({ created_time: '2026-11-01T00:00:00+0000', sales_call: v, close: v });
    assert.equal(l.strategyCall, false, v);
    assert.equal(l.closed, false, v);
  }
  const won = parseLead({ created_time: '2026-11-01T00:00:00+0000', sales_call: 'TRUE', close: 'TRUE' });
  assert.equal(won.strategyCall, true);
  assert.equal(won.closed, true);
});

test('readLeadRows: keeps real rows, skips blanks, counts unreadable ones', () => {
  const rows = [H, ...Object.values(R)];
  const { leads, unreadable } = readLeadRows(rows, 'nine-advisory');
  // 6 rows with a created_time; the shifted row's "created_time" is a name, so it is
  // kept in the list but counted unreadable (it has no date, so no range will include it).
  assert.equal(leads.length, 7);
  assert.ok(leads.every((l) => l._clientSlug === 'nine-advisory'));
  // shifted manual row (name in created_time) + row with data but no created_time
  assert.equal(unreadable, 2);
});

test('readLeadRows: a tab missing its headers throws', () => {
  assert.throws(() => readLeadRows([['Date', 'Client', 'Note'], ['1/1/2026', 'x', 'y']], 'x'), /missing headers/);
});

test('readLeadRows: an empty tab is no leads, not an error', () => {
  assert.deepEqual(readLeadRows([], 'x'), { leads: [], unreadable: 0 });
});

// --- Slice 1 AC6: the browser only ever gets the fields the screen uses ---
import { BROWSER_LEAD_FIELDS, toBrowserLead } from '../src/lib/leads.js';

test('toBrowserLead: keeps only the allowlist, never contact or sales fields', () => {
  const full = parseLead({
    ...rowsToObjects([H, R.isoBookedTrue])[0],
    'notes/summary': 'private notes',
    sales_analysis: 'private analysis',
    transcript_Link: 'https://x',
    recording_link: 'https://y',
    next_steps: 'call back',
    decisions_objections_blockers: 'price',
  });
  full.clientSlug = 'nine-advisory';
  const out = toBrowserLead(full);
  assert.deepEqual(Object.keys(out).sort(), [...BROWSER_LEAD_FIELDS].sort());
  for (const banned of ['phone', 'notes', 'salesAnalysis', 'transcriptLink', 'recordingLink', 'nextSteps',
    'objections', 'question1', 'question2', 'question3', 'answer2', 'answer3', 'callDate']) {
    assert.equal(banned in out, false, `${banned} must not reach the browser`);
  }
  assert.equal(out.fullName, 'Test Person A');
  assert.equal(out.email, 'a@example.com');
  assert.equal(out.answer1, '$2M - $15M');
  assert.equal(out.meetingBooked, true);
  assert.equal(JSON.stringify(out).includes('61400000001'), false);
});

test('isPickedUp: blank, FALSE and "No pickup yet" are not picked up; any other status is', () => {
  for (const v of [null, undefined, '', '  ', 'FALSE', 'false', 'No pickup yet', ' no pickup yet ', 'NO PICKUP YET']) {
    assert.equal(isPickedUp(v), false, `expected false for ${JSON.stringify(v)}`);
  }
  for (const v of ['TRUE', 'Follow up', 'Unqualified', 'Wrong Number', 'Opted Out', 'Not Interested', 'FAKE']) {
    assert.equal(isPickedUp(v), true, `expected true for ${JSON.stringify(v)}`);
  }
});

test('parseLead: "No pickup yet" keeps its text but is not picked up, and stays qualified', () => {
  const l = parseLead({ created_time: '2026-11-19T05:03:43+0000', pick_up: 'No pickup yet', discovery: 'Booked' });
  assert.equal(l.pickUpStatus, 'No pickup yet');
  assert.equal(l.pickedUp, false);
  assert.equal(l.qualified, true);
  assert.equal(l.qualifiedMeeting, true);
});
