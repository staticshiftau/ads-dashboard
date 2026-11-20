import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  QUICK_BOOKING_DAYS,
  LONG_LEAD_DAYS,
  MEETING_RULES,
  meetingRulesText,
  isUnqualifiedPickUp,
  meetingOutcome,
  lostKind,
  isBooking,
  isLost,
  isNotCounted,
  bookedDaysAhead,
  summarisePipeline,
  meetingBreakdown,
  lostMeetingNotes,
  meetingBadge,
} from '../src/lib/pipeline.js';
import { parseLead, getPipelineSummary, BROWSER_LEAD_FIELDS } from '../src/lib/leads.js';

// --- AC1: what a discovery cell means ---
test('AC1: Booked, blank and unrecognised values', () => {
  for (const v of ['Booked', 'booked', ' BOOKED ']) assert.equal(meetingOutcome(v, '', null), 'booked', v);
  for (const v of ['', '   ', null, undefined]) assert.equal(meetingOutcome(v, '', null), 'none', String(v));
  for (const v of ['Booked - rescheduled', 'Rescheduled', 'TRUE', 'yes', 'Pending']) {
    assert.equal(meetingOutcome(v, '', null), 'unknown', v);
  }
});

test('AC1: no-show and cancelled spellings, with no reason to leave them out', () => {
  for (const v of ['No Show', 'no show', ' No-Show ', 'NOSHOW']) assert.equal(meetingOutcome(v, '', 8), 'no_show', v);
  for (const v of ['Cancelled', 'cancelled', 'Canceled', ' CANCELLED ', 'Cancelled by prospect']) {
    assert.equal(meetingOutcome(v, '', 8), 'cancelled', v);
  }
});

test('AC1: a lost call marked unqualified or fake is left out; a near match is not', () => {
  assert.equal(meetingOutcome('No Show', 'Unqualified', 8), 'lost_unqualified');
  assert.equal(meetingOutcome('Cancelled', ' fake ', 8), 'lost_unqualified');
  assert.equal(meetingOutcome('No Show', 'Unqualified - no budget', 8), 'no_show');
  assert.equal(meetingOutcome('Cancelled', 'not interested', 8), 'cancelled');
  // Karl's exceptions are about lost calls: a call still Booked stays a booking.
  assert.equal(meetingOutcome('Booked', 'Unqualified', 1), 'booked');
});

test('AC1: a lost call booked 3 days or less ahead is left out; 4 days counts; no dates counts', () => {
  assert.equal(QUICK_BOOKING_DAYS, 3);
  for (const d of [0, 1, 2, 3]) assert.equal(meetingOutcome('No Show', '', d), 'lost_quick', `${d} days`);
  assert.equal(meetingOutcome('Cancelled', '', 3), 'lost_quick');
  assert.equal(meetingOutcome('No Show', '', 4), 'no_show');
  assert.equal(meetingOutcome('Cancelled', '', 4), 'cancelled');
  assert.equal(meetingOutcome('No Show', '', null), 'no_show');
  assert.equal(meetingOutcome('Cancelled', '', undefined), 'cancelled');
  // Both reasons apply: reported as unqualified.
  assert.equal(meetingOutcome('No Show', 'Fake', 1), 'lost_unqualified');
});

test('AC1: the helpers are the only place an outcome is compared', () => {
  assert.deepEqual(['booked', 'no_show', 'cancelled', 'lost_unqualified', 'lost_quick', 'unknown', 'none'].map(isBooking),
    [true, true, true, false, false, false, false]);
  assert.deepEqual(['booked', 'no_show', 'cancelled', 'lost_unqualified', 'lost_quick', 'unknown', 'none'].map(isLost),
    [false, true, true, false, false, false, false]);
  assert.deepEqual(['booked', 'no_show', 'cancelled', 'lost_unqualified', 'lost_quick', 'unknown', 'none'].map(isNotCounted),
    [false, false, false, true, true, false, false]);
  assert.equal(isUnqualifiedPickUp(' UNQUALIFIED '), true);
  assert.equal(isUnqualifiedPickUp('Fake'), true);
  assert.equal(isUnqualifiedPickUp('Follow up'), false);
  assert.equal(isUnqualifiedPickUp(null), false);
  assert.equal(lostKind('No-Show'), 'no_show');
  assert.equal(lostKind('Canceled'), 'cancelled');
  assert.equal(lostKind('Booked'), null);
  assert.equal(lostKind(''), null);
});

// --- AC12: lead time ---
test('AC12: days between booking and call, DD/MM/YYYY with or without a time', () => {
  assert.equal(bookedDaysAhead('28/10/2026 12:30', '30/10/2026 10:00'), 2);
  assert.equal(bookedDaysAhead('28/10/2026', '07/11/2026'), 10);
  assert.equal(bookedDaysAhead('1/2/2026', '4/2/2026 9:00 AM'), 3);
  assert.equal(bookedDaysAhead('30/10/2026 23:50', '31/10/2026 00:10'), 1); // times ignored
  assert.equal(bookedDaysAhead('5/11/2026', '5/11/2026 15:00'), 0);
  assert.equal(bookedDaysAhead('28/12/2026', '02/01/2027'), 5);
});

test('AC12: a missing, unreadable or impossible date gives null, never a small number', () => {
  assert.equal(bookedDaysAhead('', '30/10/2026'), null);
  assert.equal(bookedDaysAhead('28/10/2026', null), null);
  assert.equal(bookedDaysAhead('Booked via SMS', '30/10/2026'), null);
  assert.equal(bookedDaysAhead('28/10/2026', 'TBC'), null);
  assert.equal(bookedDaysAhead('31/02/2026', '05/03/2026'), null);
  assert.equal(bookedDaysAhead('30/10/2026', '28/10/2026'), null); // scheduled before booked
  assert.equal(bookedDaysAhead(undefined, undefined), null);
});

// --- AC2: parseLead ---
const row = (o) => parseLead({ created_time: '2026-11-01T00:00:00+0000', ...o });

test('AC2: a no-show booked 6 days ahead is a booked and qualified meeting', () => {
  const l = row({ discovery: 'No Show', pick_up: 'TRUE', call_booked_date: '01/11/2026', call_scheduled_for: '07/11/2026 10:00' });
  assert.equal(l.meetingOutcome, 'no_show');
  assert.equal(l.bookedDaysAhead, 6);
  assert.equal(l.meetingBooked, true);
  assert.equal(l.qualifiedMeeting, true);
  assert.equal(l.meetingNotLost, false);
  assert.equal(l.meetingLostKind, 'no_show');
});

test('AC2: a no-show marked unqualified is not booked (Karl, 2026-11-20)', () => {
  const l = row({ discovery: 'No Show', pick_up: 'Unqualified', call_booked_date: '01/11/2026', call_scheduled_for: '10/11/2026' });
  assert.equal(l.meetingOutcome, 'lost_unqualified');
  assert.equal(l.meetingBooked, false);
  assert.equal(l.qualifiedMeeting, false);
  assert.equal(l.meetingLostKind, 'no_show');
});

test('AC2: a cancellation booked 2 days ahead is not booked', () => {
  const l = row({ discovery: 'Cancelled', pick_up: 'opted out', call_booked_date: '01/11/2026', call_scheduled_for: '03/11/2026' });
  assert.equal(l.meetingOutcome, 'lost_quick');
  assert.equal(l.meetingBooked, false);
  assert.equal(l.qualifiedMeeting, false);
  assert.equal(l.meetingLostKind, 'cancelled');
});

test('AC2: cancelled 8 days ahead with "not interested" or "opted out" is booked and qualified', () => {
  for (const p of ['not interested', 'opted out']) {
    const l = row({ discovery: 'Cancelled', pick_up: p, call_booked_date: '01/11/2026', call_scheduled_for: '09/11/2026' });
    assert.equal(l.meetingOutcome, 'cancelled', p);
    assert.equal(l.meetingBooked, true, p);
    assert.equal(l.qualifiedMeeting, true, p);
    assert.equal(l.meetingNotLost, false, p);
  }
});

test('AC2: a lost call with no usable dates still counts', () => {
  const l = row({ discovery: 'No Show', pick_up: 'TRUE', call_booked_date: 'rang and booked', call_scheduled_for: '' });
  assert.equal(l.bookedDaysAhead, null);
  assert.equal(l.meetingBooked, true);
});

test('AC2: an unknown outcome is not booked; Booked + unqualified is booked, not qualified, as before', () => {
  const u = row({ discovery: 'Booked - rescheduled', pick_up: 'TRUE' });
  assert.equal(u.meetingOutcome, 'unknown');
  assert.equal(u.meetingBooked, false);
  assert.equal(u.meetingLostKind, null);
  const b = row({ discovery: 'Booked', pick_up: 'Unqualified' });
  assert.equal(b.meetingBooked, true);
  assert.equal(b.qualifiedMeeting, false);
  assert.equal(b.meetingNotLost, true);
  const none = row({});
  assert.equal(none.meetingOutcome, 'none');
  assert.equal(none.meetingBooked, false);
});

// --- AC4: one summariser ---
const fixture = [
  row({ discovery: 'Booked', pick_up: 'TRUE', sales_call: 'TRUE', close: 'TRUE' }),
  row({ discovery: 'Booked', pick_up: 'Unqualified' }),
  row({ discovery: 'No Show', pick_up: 'TRUE', call_booked_date: '01/11/2026', call_scheduled_for: '14/11/2026' }),
  row({ discovery: 'No Show', pick_up: 'Follow up', call_booked_date: '01/11/2026', call_scheduled_for: '06/11/2026' }),
  row({ discovery: 'Cancelled', pick_up: 'opted out', call_booked_date: 'note', call_scheduled_for: '' }),
  row({ discovery: 'Cancelled', pick_up: 'Fake', call_booked_date: '01/11/2026', call_scheduled_for: '12/11/2026' }),
  row({ discovery: 'No Show', pick_up: '', call_booked_date: '01/11/2026', call_scheduled_for: '02/11/2026' }),
  row({ discovery: 'Rescheduled', pick_up: 'TRUE' }),
  row({ pick_up: 'FALSE' }),
  row({ pick_up: 'Unqualified' }),
];

test('AC4: summarisePipeline adds the outcome counts and the parts add up', () => {
  const s = summarisePipeline(fixture);
  assert.equal(s.total, 10);
  assert.equal(s.meetingsBooked, 5);
  assert.equal(s.meetingsNotLost, 2);
  assert.equal(s.noShows, 2);
  assert.equal(s.cancellations, 1);
  assert.equal(s.meetingsNotLost + s.noShows + s.cancellations, s.meetingsBooked);
  assert.equal(s.qualifiedMeetings, 4);
  assert.equal(s.unqualifiedMeetings, 1);
  assert.equal(s.lostUnqualified, 1);
  assert.equal(s.lostQuick, 1);
  assert.equal(s.unknownOutcomes, 1);
  assert.equal(LONG_LEAD_DAYS, 10);
  assert.equal(s.lostBookedFarAhead, 1); // 13 days
  assert.equal(s.lostNoDates, 1);
});

test('AC4: every field the pages read before is still there with the same meaning', () => {
  const s = summarisePipeline(fixture);
  assert.equal(s.qualifiedLeads, 7);
  assert.equal(s.pickedUp, 8);
  assert.equal(s.strategyCalls, 1);
  assert.equal(s.closed, 1);
  assert.equal(s.followUps, 0);
  assert.equal(s.pickUpRate, 0.8);
  assert.equal(s.meetingRate, 0.5);
  assert.equal(s.scRate, 0.1);
  assert.equal(s.closeRate, 0.1);
  assert.deepEqual(getPipelineSummary(fixture), s);
  const empty = summarisePipeline([]);
  assert.equal(empty.total, 0);
  assert.equal(empty.meetingRate, 0);
  assert.equal(empty.meetingsBooked, 0);
});

test('AC4: leads that carry only the flags (no outcome) still summarise', () => {
  const s = summarisePipeline([{ qualified: true, meetingBooked: true, qualifiedMeeting: true }, { qualified: true }]);
  assert.equal(s.meetingsBooked, 1);
  assert.equal(s.meetingsNotLost, 1);
  assert.equal(s.noShows, 0);
});

// --- AC10, AC11: the words on the page ---
test('AC10: card subtext names each part and leaves out zeros', () => {
  assert.equal(meetingBreakdown(summarisePipeline(fixture)), '2 held or upcoming, 2 no-show, 1 cancelled');
  assert.equal(meetingBreakdown({ meetingsNotLost: 3, noShows: 0, cancellations: 0 }), '3 held or upcoming');
  assert.equal(meetingBreakdown({ meetingsNotLost: 0, noShows: 1, cancellations: 0 }), '1 no-show');
  assert.equal(meetingBreakdown({ meetingsNotLost: 0, noShows: 0, cancellations: 0 }), '');
  assert.equal(meetingBreakdown(null), '');
});

test('AC11: the line under the cards, each part only when above zero', () => {
  const notes = lostMeetingNotes(summarisePipeline(fixture));
  assert.deepEqual(notes.map((n) => n.text), [
    'Lost meetings: 2 no-show, 1 cancelled.',
    '1 of the 3 was booked 10 or more days ahead.',
    '1 has no usable dates.',
    'Not counted: 1 no-show or cancelled call marked unqualified or fake, 1 booked 3 days or less ahead.',
    '1 lead has a discovery value the dashboard does not recognise and is not counted. Check the Leads Tracker.',
  ]);
  assert.deepEqual(notes.map((n) => n.tone), ['muted', 'muted', 'muted', 'muted', 'warn']);
});

test('AC11: nothing to say gives no line; plurals read properly', () => {
  assert.deepEqual(lostMeetingNotes(summarisePipeline([row({ discovery: 'Booked' }), row({})])), []);
  assert.deepEqual(lostMeetingNotes(null), []);
  const s = { noShows: 4, cancellations: 0, lostBookedFarAhead: 3, lostNoDates: 2, lostUnqualified: 0, lostQuick: 2, unknownOutcomes: 3 };
  assert.deepEqual(lostMeetingNotes(s).map((n) => n.text), [
    'Lost meetings: 4 no-show.',
    '3 of the 4 were booked 10 or more days ahead.',
    '2 have no usable dates.',
    'Not counted: 2 no-show or cancelled calls booked 3 days or less ahead.',
    '3 leads have a discovery value the dashboard does not recognise and are not counted. Check the Leads Tracker.',
  ]);
  const onlyUnq = { noShows: 0, cancellations: 0, lostBookedFarAhead: 0, lostNoDates: 0, lostUnqualified: 2, lostQuick: 0, unknownOutcomes: 0 };
  assert.deepEqual(lostMeetingNotes(onlyUnq).map((n) => n.text), [
    'Not counted: 2 no-show or cancelled calls marked unqualified or fake.',
  ]);
});

// --- AC13: the badge ---
test('AC13: the leads table badge follows the outcome', () => {
  const badge = (o) => meetingBadge(row(o));
  assert.deepEqual(badge({ discovery: 'Booked' }), { label: 'Meeting', tone: 'meeting' });
  assert.deepEqual(badge({ discovery: 'No Show', call_booked_date: '01/11/2026', call_scheduled_for: '09/11/2026' }), { label: 'No show', tone: 'lost' });
  assert.deepEqual(badge({ discovery: 'Canceled' }), { label: 'Cancelled', tone: 'lost' });
  assert.deepEqual(badge({ discovery: 'No Show', pick_up: 'Fake' }), { label: 'No show, not counted', tone: 'notCounted' });
  assert.deepEqual(badge({ discovery: 'Cancelled', call_booked_date: '01/11/2026', call_scheduled_for: '02/11/2026' }), { label: 'Cancelled, not counted', tone: 'notCounted' });
  assert.equal(badge({ discovery: 'Rescheduled' }), null);
  assert.equal(badge({}), null);
  // A lead that carries only the old flag still reads as a meeting.
  assert.deepEqual(meetingBadge({ meetingBooked: true }), { label: 'Meeting', tone: 'meeting' });
});

// --- AC14: what reaches the browser ---
test('AC14: the outcome fields reach the browser; dates do not', () => {
  for (const f of ['meetingOutcome', 'meetingNotLost', 'bookedDaysAhead', 'meetingLostKind']) {
    assert.ok(BROWSER_LEAD_FIELDS.includes(f), f);
  }
  for (const f of ['callBookedDate', 'callScheduledFor', 'discovery', 'phone', 'notes']) {
    assert.equal(BROWSER_LEAD_FIELDS.includes(f), false, f);
  }
});

// --- AC22, AC23: the rules as shown on the dashboard ---
test('AC23: the panel text names every rule the code applies, built from the same threshold', () => {
  const text = meetingRulesText();
  for (const word of [`${QUICK_BOOKING_DAYS} days`, 'unqualified', 'fake', 'No Show', 'Cancelled', 'Booked']) {
    assert.ok(text.includes(word), `rules text must mention "${word}"`);
  }
  assert.ok(text.includes('3 days or less ahead'));
  assert.deepEqual(MEETING_RULES.sections.map((s) => s.title),
    ['Meetings booked', 'Not counted', 'Qualified meetings', 'Dates', 'Not seen']);
  assert.equal(MEETING_RULES.footer, 'Rules set by Karl, 19 and 20 Nov 2026.');
  assert.ok(!text.includes('—'), 'no em dashes');
});
