/**
 * What counts as a booked meeting, and the pipeline numbers built from it.
 *
 * No imports, so the server (leads.js) and the browser (both pages, the tables)
 * run the same code. This is the only file that reads a discovery value or compares
 * a meeting outcome. Everything else uses the flags parseLead sets, or the helpers here.
 *
 * Rules set by Karl, 19 and 20 Nov 2026:
 *  - A lead whose discovery cell says Booked, No Show or Cancelled is a booked meeting.
 *    The cell is overwritten after the call, so counting only "Booked" made a meeting
 *    vanish once it was lost, and the ad took the blame for a no-show.
 *  - A no-show or cancelled call is NOT counted when pick_up is exactly unqualified
 *    or fake, or when the call was booked QUICK_BOOKING_DAYS or fewer days ahead.
 *  - A lost call with no usable dates still counts: a missing date is not evidence
 *    of a quick booking.
 *
 * MEETING_RULES below is the same rules in plain words, shown behind the "i" on the
 * dashboard. Change a rule here and change its sentence in the same edit.
 */

/** A no-show or cancelled call booked this many days ahead, or fewer, is not counted. */
export const QUICK_BOOKING_DAYS = 3;
/** Lost calls booked this many days ahead, or more, are named on the client page. A description, not a rule. */
export const LONG_LEAD_DAYS = 10;

const clean = (v) => String(v ?? '').trim().toLowerCase();

/** pick_up says the lead is unqualified or fake. Exact match only: "Unqualified - no budget" is not. */
export function isUnqualifiedPickUp(pickUp) {
  const p = clean(pickUp);
  return p === 'unqualified' || p === 'fake';
}

/** 'no_show', 'cancelled', or null when the discovery cell does not say the call was lost. */
export function lostKind(discovery) {
  const d = clean(discovery);
  if (d === 'no show' || d === 'no-show' || d === 'noshow') return 'no_show';
  if (d.includes('cancel')) return 'cancelled';
  return null;
}

/**
 * One of: booked, none, unknown, lost_unqualified, lost_quick, no_show, cancelled.
 * `unknown` is a hand-typed value this code does not recognise. It is never guessed at:
 * it is counted and shown on the page so it cannot drop meetings silently.
 */
export function meetingOutcome(discovery, pickUp, bookedDaysAhead) {
  const d = clean(discovery);
  if (d === '') return 'none';
  if (d === 'booked') return 'booked';
  const kind = lostKind(d);
  if (!kind) return 'unknown';
  if (isUnqualifiedPickUp(pickUp)) return 'lost_unqualified';
  if (typeof bookedDaysAhead === 'number' && bookedDaysAhead >= 0 && bookedDaysAhead <= QUICK_BOOKING_DAYS) {
    return 'lost_quick';
  }
  return kind;
}

/** The outcome counts as a booked meeting. */
export const isBooking = (outcome) => outcome === 'booked' || outcome === 'no_show' || outcome === 'cancelled';
/** A booked meeting that was later lost, and still counts. */
export const isLost = (outcome) => outcome === 'no_show' || outcome === 'cancelled';
/** A lost call left out of the count. */
export const isNotCounted = (outcome) => outcome === 'lost_unqualified' || outcome === 'lost_quick';

function calendarDay(value) {
  const m = String(value ?? '').trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\D|$)/);
  if (!m) return null;
  const [day, month, year] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const ms = Date.UTC(year, month - 1, day);
  const d = new Date(ms);
  // 31/02 rolls over to March: reject it, do not read it as a real date.
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return null;
  return ms;
}

/**
 * Whole calendar days from call_booked_date to call_scheduled_for (DD/MM/YYYY, times
 * ignored). null when either date is missing, is free text, or the call is dated
 * before the booking. null means "no usable dates", never "booked close in".
 */
export function bookedDaysAhead(callBookedDate, callScheduledFor) {
  const booked = calendarDay(callBookedDate);
  const scheduled = calendarDay(callScheduledFor);
  if (booked === null || scheduled === null) return null;
  const days = Math.round((scheduled - booked) / 86400000);
  return days < 0 ? null : days;
}

/**
 * Pipeline numbers for a list of parsed leads. The one summariser: the server's
 * unfiltered numbers and the pages' filtered numbers both come from here.
 */
export function summarisePipeline(leads) {
  const list = leads || [];
  const count = (test) => list.filter(test).length;
  const total = list.length;
  const meetingsBooked = count((l) => l.meetingBooked);
  const qualifiedMeetings = count((l) => l.qualifiedMeeting);
  const pickedUp = count((l) => l.pickedUp);
  const strategyCalls = count((l) => l.strategyCall);
  const closed = count((l) => l.closed);
  const lost = list.filter((l) => l.meetingBooked && isLost(l.meetingOutcome));
  const rate = (n) => (total > 0 ? n / total : 0);

  return {
    total,
    qualifiedLeads: count((l) => l.qualified),
    pickedUp,
    meetingsBooked,
    qualifiedMeetings,
    unqualifiedMeetings: count((l) => l.meetingBooked && !l.qualifiedMeeting),
    followUps: count((l) => l.followUp),
    strategyCalls,
    closed,
    pickUpRate: rate(pickedUp),
    meetingRate: rate(meetingsBooked),
    scRate: rate(strategyCalls),
    closeRate: rate(closed),
    // What happened to the bookings. The first three add up to meetingsBooked.
    meetingsNotLost: meetingsBooked - lost.length,
    noShows: lost.filter((l) => l.meetingOutcome === 'no_show').length,
    cancellations: lost.filter((l) => l.meetingOutcome === 'cancelled').length,
    // Lost calls left out of meetingsBooked, and why.
    lostUnqualified: count((l) => l.meetingOutcome === 'lost_unqualified'),
    lostQuick: count((l) => l.meetingOutcome === 'lost_quick'),
    unknownOutcomes: count((l) => l.meetingOutcome === 'unknown'),
    // How far ahead the counted lost calls were booked.
    lostBookedFarAhead: lost.filter((l) => typeof l.bookedDaysAhead === 'number' && l.bookedDaysAhead >= LONG_LEAD_DAYS).length,
    lostNoDates: lost.filter((l) => typeof l.bookedDaysAhead !== 'number').length,
  };
}

/** "2 held or upcoming, 1 no-show, 1 cancelled", leaving out any part that is zero. */
export function meetingBreakdown(summary) {
  if (!summary) return '';
  return [
    [summary.meetingsNotLost, 'held or upcoming'],
    [summary.noShows, 'no-show'],
    [summary.cancellations, 'cancelled'],
  ]
    .filter(([n]) => n > 0)
    .map(([n, word]) => `${n} ${word}`)
    .join(', ');
}

/**
 * The line under the metric cards: what was lost, how far ahead it was booked, what
 * was left out, and any discovery value that could not be read. [] when there is
 * nothing to say. tone 'warn' is shown in yellow.
 */
export function lostMeetingNotes(summary) {
  if (!summary) return [];
  const s = summary;
  const notes = [];
  const lost = (s.noShows || 0) + (s.cancellations || 0);

  if (lost > 0) {
    const parts = [];
    if (s.noShows > 0) parts.push(`${s.noShows} no-show`);
    if (s.cancellations > 0) parts.push(`${s.cancellations} cancelled`);
    notes.push({ tone: 'muted', text: `Lost meetings: ${parts.join(', ')}.` });
    if (s.lostBookedFarAhead > 0) {
      notes.push({
        tone: 'muted',
        text: `${s.lostBookedFarAhead} of the ${lost} ${s.lostBookedFarAhead === 1 ? 'was' : 'were'} booked ${LONG_LEAD_DAYS} or more days ahead.`,
      });
    }
    if (s.lostNoDates > 0) {
      notes.push({ tone: 'muted', text: `${s.lostNoDates} ${s.lostNoDates === 1 ? 'has' : 'have'} no usable dates.` });
    }
  }

  const left = [];
  const calls = (n) => `${n} no-show or cancelled ${n === 1 ? 'call' : 'calls'}`;
  if (s.lostUnqualified > 0) left.push(`${calls(s.lostUnqualified)} marked unqualified or fake`);
  if (s.lostQuick > 0) {
    const what = left.length > 0 ? `${s.lostQuick}` : calls(s.lostQuick);
    left.push(`${what} booked ${QUICK_BOOKING_DAYS} days or less ahead`);
  }
  if (left.length > 0) notes.push({ tone: 'muted', text: `Not counted: ${left.join(', ')}.` });

  if (s.unknownOutcomes > 0) {
    const n = s.unknownOutcomes;
    notes.push({
      tone: 'warn',
      text: `${n} ${n === 1 ? 'lead has' : 'leads have'} a discovery value the dashboard does not recognise and ${n === 1 ? 'is' : 'are'} not counted. Check the Leads Tracker.`,
    });
  }
  return notes;
}

/**
 * The badge the leads table shows for a lead's meeting, or null when it has none.
 * tone: 'meeting' (held or upcoming), 'lost' (counted), 'notCounted' (left out, grey).
 */
export function meetingBadge(lead) {
  if (!lead) return null;
  const words = { no_show: 'No show', cancelled: 'Cancelled' };
  if (isNotCounted(lead.meetingOutcome)) {
    return { label: `${words[lead.meetingLostKind] || 'Lost'}, not counted`, tone: 'notCounted' };
  }
  if (!lead.meetingBooked) return null;
  if (isLost(lead.meetingOutcome)) return { label: words[lead.meetingOutcome], tone: 'lost' };
  return { label: 'Meeting', tone: 'meeting' };
}

/** The rules in plain words, shown behind the "i" beside the meeting numbers. */
export const MEETING_RULES = Object.freeze({
  title: 'How meetings are counted',
  sections: Object.freeze([
    {
      title: 'Meetings booked',
      lines: [
        'A lead whose discovery cell in the Leads Tracker says Booked, No Show or Cancelled.',
        'A call counts for the ad even if the prospect later cancelled or did not show.',
      ],
    },
    {
      title: 'Not counted',
      lines: [
        'A no-show or cancelled call marked unqualified or fake in pick-up.',
        `A no-show or cancelled call booked ${QUICK_BOOKING_DAYS} days or less ahead.`,
      ],
    },
    {
      title: 'Qualified meetings',
      lines: ['Meetings booked, minus any whose pick-up says unqualified or fake.'],
    },
    {
      title: 'Dates',
      lines: ['A meeting sits in the period its lead came in, not the day it was booked.'],
    },
    {
      title: 'Not seen',
      lines: [
        'A booking that never reached the Leads Tracker.',
        'A discovery value other than Booked, No Show or Cancelled (shown in yellow under the cards).',
      ],
    },
  ]),
  footer: 'Rules set by Karl, 19 and 20 Nov 2026.',
});

/** The rules as one block of text, for tests and screen readers. */
export function meetingRulesText() {
  return [
    MEETING_RULES.title,
    ...MEETING_RULES.sections.map((s) => `${s.title}. ${s.lines.join(' ')}`),
    MEETING_RULES.footer,
  ].join('\n');
}
