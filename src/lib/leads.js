/**
 * Fetch and process leads data from the Leads Tracker Google Sheet.
 * These sheets track the full sales pipeline: Lead -> Pick Up -> Meeting -> SC -> Close
 *
 * Read through the service account (src/lib/google.js), not the public link endpoint.
 * Cells come back as the text shown in the sheet, so checkbox-style cells arrive as
 * "TRUE"/"FALSE" strings, next to outcomes typed by hand ("No Show", "Cancelled").
 * isTicked() reads them; never use !! on a cell.
 */

import { LEADS_TRACKER_ID, batchReadTabs, readTab, rowsToObjects } from './google.js';
import { lastNDates } from './dates.js';
import {
  bookedDaysAhead,
  isBooking,
  isUnqualifiedPickUp,
  lostKind,
  meetingOutcome,
  summarisePipeline,
} from './pipeline.js';

// Leads tracker tabs, one per client, all in the same spreadsheet.
// sheetTab must match the tab title exactly (the ExecLenz tab is titled "Execlenz").
export const LEADS_SHEETS = [
  { sheetTab: 'Static Shift', clientSlug: 'static-shift' },
  { sheetTab: 'Angela Henderson', clientSlug: 'ange-henderson' },
  { sheetTab: 'Nine Advisory', clientSlug: 'nine-advisory' },
  { sheetTab: 'Execlenz', clientSlug: 'execlenz' },
];

// A tab without these headers is the wrong tab or a broken one: refuse it.
const REQUIRED_HEADERS = ['created_time', 'ad_name', 'campaign_name'];
// pick_up values that mean the setter has not reached the lead yet (lowercased).
const NOT_PICKED_UP = ['false', 'no pickup yet'];

/**
 * Is a stage cell ticked? Only TRUE or yes (any case) counts. Everything else is not:
 * blank, FALSE, and the outcomes the team types by hand in the same columns
 * ("No Show", "Cancelled", "NA (NO SHOW/CANCELLED DISCOVERY)"). Found by the
 * 2026-11-16 parity check: Nine's close column held "No Show" four times.
 */
export function isTicked(v) {
  if (v === true) return true;
  if (v === null || v === undefined || typeof v !== 'string') return false;
  return /^(true|yes)$/i.test(v.trim());
}

/**
 * The Sydney date (YYYY-MM-DD) a lead was created, or '' if it cannot be read.
 * ISO times from Meta are UTC and get bucketed by the Sydney date so counts match
 * the weekly metrics sheets. Manual rows use DD/MM/YYYY (the sheet locale is en_AU).
 */
export function parseCreatedDate(createdTime) {
  const t = String(createdTime || '').trim();
  if (!t) return '';
  if (/^\d{4}-/.test(t)) {
    // Only a real ISO time ("2026-11-01T10:00:00+0000") is converted. "2026-07-25 06:48 AEST"
    // contains a T inside AEST and is already a local (Sydney-side) date: take the date part.
    if (!/^\d{4}-\d{2}-\d{2}T/.test(t)) {
      return /^\d{4}-\d{2}-\d{2}/.test(t) ? t.slice(0, 10) : '';
    }
    const d = new Date(t.replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));
    return isNaN(d) ? '' : d.toLocaleDateString('en-CA', { timeZone: 'Australia/Sydney' });
  }
  const parts = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (parts) return `${parts[3]}-${parts[2].padStart(2, '0')}-${parts[1].padStart(2, '0')}`;
  return '';
}

/**
 * Turn one tab's rows into lead rows, and count rows that hold data but cannot be
 * read (no created_time, or one that is not a date), so they are never dropped
 * silently (Slice 1, AC12). Throws if the tab is missing its headers.
 */
export function readLeadRows(rows, clientSlug) {
  const header = (rows[0] || []).map((h) => String(h ?? '').trim());
  const missing = REQUIRED_HEADERS.filter((h) => !header.includes(h));
  if (rows.length > 0 && missing.length > 0) {
    throw new Error(`Leads Tracker tab is missing headers: ${missing.join(', ')}`);
  }
  const leads = [];
  let unreadable = 0;
  for (const obj of rowsToObjects(rows)) {
    const hasData = Object.values(obj).some((v) => v !== null && String(v).trim() !== '');
    if (!hasData) continue;
    if (!obj.created_time) {
      if (obj.ad_name || obj.full_name || obj.email || obj.phone) unreadable++;
      continue;
    }
    if (!parseCreatedDate(obj.created_time)) unreadable++;
    obj._clientSlug = clientSlug;
    leads.push(obj);
  }
  return { leads, unreadable };
}

/**
 * Fetch leads from all tracker tabs, dedup, tag with clientSlug.
 */
export async function fetchAllLeads() {
  return (await fetchAllLeadsWithStatus()).leads;
}

/**
 * Same as fetchAllLeads, but also says which tracker tabs loaded.
 * tabStatus is { [clientSlug]: 'ok' | 'error' }. A tab that fails to load must not be
 * read as "this client has no leads" - callers check tabStatus before judging anything.
 * tabUnreadable is { [clientSlug]: number of rows that could not be read }.
 *
 * One batch request for all tabs. If it fails, each tab is read on its own so one
 * broken tab does not take every client down.
 */
export async function fetchAllLeadsWithStatus() {
  const tabs = LEADS_SHEETS.map((s) => s.sheetTab);
  let perTab;
  try {
    const all = await batchReadTabs(LEADS_TRACKER_ID, tabs, 'FORMATTED_VALUE');
    perTab = all.map((rows) => ({ ok: true, rows }));
  } catch (err) {
    console.error('[leads.js] Batch read failed, reading tabs one by one:', err?.message);
    perTab = await Promise.all(
      tabs.map(async (tab) => {
        try {
          return { ok: true, rows: await readTab(LEADS_TRACKER_ID, tab, 'FORMATTED_VALUE') };
        } catch (e) {
          return { ok: false, error: e };
        }
      })
    );
  }

  const allLeads = [];
  const seen = new Set();
  const tabStatus = {};
  const tabUnreadable = {};

  perTab.forEach((r, i) => {
    const { sheetTab, clientSlug } = LEADS_SHEETS[i];
    let parsed = null;
    if (r.ok) {
      try {
        parsed = readLeadRows(r.rows, clientSlug);
      } catch (e) {
        r = { ok: false, error: e };
      }
    }
    if (!r.ok) {
      tabStatus[clientSlug] = 'error';
      console.error(`[leads.js] Tab "${sheetTab}" failed to load:`, r.error?.message);
      return;
    }
    tabStatus[clientSlug] = 'ok';
    tabUnreadable[clientSlug] = parsed.unreadable;
    parsed.leads.forEach((lead) => {
      // Dedup per client by phone + created_time (scoped so cross-tab leads don't collide)
      const key = `${lead._clientSlug}_${lead.phone || lead.email || ''}_${lead.created_time || ''}`;
      if (!seen.has(key)) {
        seen.add(key);
        allLeads.push(lead);
      }
    });
  });

  return { leads: allLeads, tabStatus, tabUnreadable };
}

/**
 * Parse a lead row into a clean object
 */
export function isPickedUp(status) {
  const s = String(status ?? '').trim().toLowerCase();
  return s !== '' && !NOT_PICKED_UP.includes(s);
}

export function parseLead(raw) {
  const createdTime = raw.created_time || '';
  const createdDate = parseCreatedDate(createdTime);
  // pick_up: any status means the setter reached the lead, except blank, FALSE and
  // "No pickup yet" (Karl, 2026-11-19: FALSE meant not picked up, now written in words).
  const pickUpStatus = String(raw['pick_up'] ?? '').trim();
  // The discovery cell is read here and nowhere else. What it means, and which lost
  // calls are left out of the count, is decided in pipeline.js.
  const discovery = raw['discovery'];
  const daysAhead = bookedDaysAhead(raw.call_booked_date, raw.call_scheduled_for);
  const outcome = meetingOutcome(discovery, pickUpStatus, daysAhead);
  const qualified = !isUnqualifiedPickUp(pickUpStatus);
  const meetingBooked = isBooking(outcome);

  return {
    createdTime,
    createdDate,
    adName: raw.ad_name || '',
    adSetName: raw.adset_name || '',
    campaignName: raw.campaign_name || '',
    formName: raw.form_name || '',
    platform: raw.platform || '',
    fullName: raw.full_name || '',
    email: raw.email || '',
    phone: raw.phone || '',
    // Qualification
    question1: raw.question_1 || '',
    answer1: raw.answer_1 || '',
    question2: raw.question_2 || '',
    answer2: raw.answer_2 || '',
    question3: raw.question_3 || '',
    answer3: raw.answer_3 || '',
    // Pipeline stages (truthy = completed that stage)
    pickUpStatus,
    pickedUp: isPickedUp(pickUpStatus),
    qualified,
    // Booked, plus a no-show or cancellation that still counts for the ad.
    meetingBooked,
    qualifiedMeeting: meetingBooked && qualified,
    meetingOutcome: outcome,
    meetingNotLost: outcome === 'booked',
    // 'no_show' or 'cancelled' for any lost call, counted or not, so the leads table can say which.
    meetingLostKind: lostKind(discovery),
    bookedDaysAhead: daysAhead,
    followUp: false,
    strategyCall: isTicked(raw['sales_call']),
    closed: isTicked(raw['close']),
    // Extras
    notes: raw['notes/summary'] || '',
    callDate: raw.call_date || '',
    leadScore: raw.lead_Score || '',
    transcriptLink: raw.transcript_Link || '',
    recordingLink: raw.recording_link || '',
    salesAnalysis: raw.sales_analysis || '',
    nextSteps: raw.next_steps || '',
    objections: raw.decisions_objections_blockers || '',
  };
}

/**
 * Try to match a lead to a client based on ad/campaign/adset name overlap.
 * Uses fuzzy word-overlap matching since names vary between Meta lead forms and the Ads API.
 * Returns the client slug or null if no match.
 */
export function matchLeadToClient(lead, clientDataMap) {
  // clientDataMap: { slug: { adNames: Set, campaignNames: Set, adSetNames: Set } }
  const leadAdName = (lead.adName || '').toLowerCase();
  const leadCampaign = (lead.campaignName || '').toLowerCase();
  const leadAdSet = (lead.adSetName || '').toLowerCase();

  // Extract significant words (3+ chars, not common words)
  const stopWords = new Set(['the', 'and', 'for', 'with', 'from', 'that', 'this', 'are', 'was', 'not']);
  function getWords(str) {
    return str.split(/[\s|,\-–—/]+/)
      .map(w => w.replace(/[^a-z0-9]/g, ''))
      .filter(w => w.length >= 3 && !stopWords.has(w));
  }

  const leadWords = new Set([
    ...getWords(leadAdName),
    ...getWords(leadCampaign),
    ...getWords(leadAdSet),
  ]);

  let bestMatch = null;
  let bestScore = 0;

  for (const [slug, data] of Object.entries(clientDataMap)) {
    const clientWords = new Set();
    for (const name of data.adNames || []) {
      getWords(name.toLowerCase()).forEach(w => clientWords.add(w));
    }
    for (const name of data.campaignNames || []) {
      getWords(name.toLowerCase()).forEach(w => clientWords.add(w));
    }
    for (const name of data.adSetNames || []) {
      getWords(name.toLowerCase()).forEach(w => clientWords.add(w));
    }

    // Count overlapping words
    let overlap = 0;
    for (const word of leadWords) {
      if (clientWords.has(word)) overlap++;
    }

    if (overlap > bestScore && overlap >= 2) {
      bestScore = overlap;
      bestMatch = slug;
    }
  }

  return bestMatch;
}

/**
 * Process all leads into structured data with pipeline stats.
 * Each lead gets its clientSlug from the sheet tab it came from.
 */
export function processLeads(rawLeads) {
  const leads = rawLeads.map((raw) => {
    const lead = parseLead(raw);
    lead.clientSlug = raw._clientSlug || 'static-shift';
    return lead;
  });

  return leads;
}

/**
 * Get pipeline summary stats from a list of processed leads
 */
export function getPipelineSummary(leads) {
  return summarisePipeline(leads);
}

/**
 * Filter leads by date range (last N days): the same N dates the spend is asked for
 * (Karl, 2026-12-18). See dates.js.
 *
 * timeZone is the ad account's timezone, so the window starts on the same date as that
 * account's spend. It may be a name, or a function that gives the name for a lead (for a
 * list that mixes clients). Left out, the window is counted in Sydney.
 *
 * The lead's own date is not changed: it stays the Sydney date it was written with.
 */
export function filterLeadsByDays(leads, days, timeZone) {
  if (!days) return leads;
  const zoneOf = typeof timeZone === 'function' ? timeZone : () => timeZone;
  const sinceByZone = new Map();
  const sinceFor = (zone) => {
    const key = zone || '';
    if (!sinceByZone.has(key)) sinceByZone.set(key, lastNDates(days, { timeZone: zone || undefined }).since);
    return sinceByZone.get(key);
  };

  return leads.filter((l) => l.createdDate >= sinceFor(zoneOf(l)));
}

/**
 * Filter leads by explicit date range (since/until as YYYY-MM-DD strings)
 */
export function filterLeadsByDateRange(leads, since, until) {
  return leads.filter((l) => l.createdDate >= since && l.createdDate <= until);
}

/**
 * The only lead fields sent to the browser (Slice 1, AC6). Built from what the pages
 * render or calculate from (grep of src/components and src/app, 2026-11-16).
 * Contact details beyond name and email, form answers other than the revenue band,
 * notes, call links and sales analysis never leave the server.
 *
 * Apply this only when leads are serialised for the browser. Server code (verdicts,
 * health, pipeline stats, dedup) keeps the full parsed lead.
 */
export const BROWSER_LEAD_FIELDS = Object.freeze([
  'createdTime',
  'createdDate',
  'adName',
  'adSetName',
  'campaignName',
  'formName',
  'platform',
  'fullName',
  'email',
  'answer1',
  'leadScore',
  'followUp',
  'pickUpStatus',
  'pickedUp',
  'qualified',
  'meetingBooked',
  'qualifiedMeeting',
  'meetingOutcome',
  'meetingNotLost',
  'meetingLostKind',
  'bookedDaysAhead',
  'strategyCall',
  'closed',
  'clientSlug',
]);

export function toBrowserLead(lead) {
  const out = {};
  for (const f of BROWSER_LEAD_FIELDS) out[f] = lead[f];
  return out;
}
