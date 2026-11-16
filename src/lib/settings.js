/**
 * Per-client KPI targets, kept in a "Settings" tab of the Leads Tracker spreadsheet.
 *
 * Columns: Date | Client | CostPerMeeting | CostPerQualifiedMeeting | CPL | CallQualifiedRate | LeadQualifiedRate
 * Rows are append-only. The last row for a client wins; older rows are the history.
 *
 * Read through the service account with raw (unformatted) values, so a target cell
 * formatted "$150.00" or "40%" still reads as a number (Slice 1, AC9).
 *
 * Unlike the old notes reader, a failed read THROWS. An empty result here would be read
 * as "no targets set", and a verdict must never be built on targets that failed to load.
 */

import { LEADS_TRACKER_ID, getSheetsClient, readTab, rowsToObjects } from './google.js';

const SETTINGS_TAB = 'Settings';

const COLUMNS = [
  ['CostPerMeeting', 'costPerMeeting'],
  ['CostPerQualifiedMeeting', 'costPerQualifiedMeeting'],
  ['CPL', 'cpl'],
  ['CallQualifiedRate', 'callQualifiedRate'],
  ['LeadQualifiedRate', 'leadQualifiedRate'],
];

export const EMPTY_TARGETS = Object.fromEntries(COLUMNS.map(([, key]) => [key, null]));

/** A raw target cell as a positive number, or null. Tolerates "$150" or "40%" text too. */
function toTarget(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(String(v).replace(/[$,%\s]/g, ''));
  return isFinite(n) && n > 0 ? n : null;
}

/**
 * Read every client's current targets. Returns { [clientSlug]: targets }.
 * Throws if the tab cannot be read or has the wrong headers.
 */
export async function readAllSettings() {
  let rows;
  try {
    rows = await readTab(LEADS_TRACKER_ID, SETTINGS_TAB, 'UNFORMATTED_VALUE');
  } catch (err) {
    throw new Error(`Settings read failed: ${err?.message || 'unknown error'}`);
  }

  const header = (rows[0] || []).map((h) => String(h ?? '').trim());
  if (!header.includes('Client') || !header.includes('CostPerQualifiedMeeting')) {
    throw new Error('Settings read failed: the Settings tab is missing or has the wrong headers');
  }

  const bySlug = {};
  for (const obj of rowsToObjects(rows)) {
    const slug = String(obj.Client || '').trim();
    if (!slug) continue;
    const targets = {};
    for (const [col, key] of COLUMNS) targets[key] = toTarget(obj[col]);
    bySlug[slug] = targets; // rows are in sheet order, so the last one wins
  }
  return bySlug;
}

/**
 * Append a new settings row for a client. Throws if the write fails.
 * `values` must already be validated (see validateTargets in verdict.js).
 */
export async function appendSettings(clientSlug, values) {
  let sheets;
  try {
    sheets = await getSheetsClient();
  } catch {
    throw new Error('Google service account not configured, so settings cannot be saved');
  }

  const stamp = new Date().toLocaleString('en-AU', {
    timeZone: 'Australia/Sydney',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });

  await sheets.spreadsheets.values.append({
    spreadsheetId: LEADS_TRACKER_ID,
    range: `${SETTINGS_TAB}!A:G`,
    valueInputOption: 'RAW',
    requestBody: {
      values: [[stamp, clientSlug, ...COLUMNS.map(([, k]) => (values[k] === null ? '' : values[k]))]],
    },
  });
}
