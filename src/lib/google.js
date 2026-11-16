/**
 * The one Google Sheets client for the dashboard, signed in as the service account
 * (dashboard-notes@static-shift-ads-dashboard.iam.gserviceaccount.com).
 *
 * Replaces the public link endpoint, which only works while the Leads Tracker is
 * shared "anyone with the link" (Slice 1, AC8 and AC9).
 *
 * Every failure THROWS: missing credentials, an API error, a missing tab. Nothing
 * here returns empty rows for a read that did not happen.
 */

export const LEADS_TRACKER_ID = '18UReQjJDNgP0976BPiaOjP9DRcxvA6e-Q8SsCiS0aMc';

let clientPromise = null;
let testClient = null;

/** Tests only: swap in a fake Sheets client (pass null to restore the real one). */
export function setSheetsClientForTests(client) {
  testClient = client;
  clientPromise = null;
}

/** Build the Sheets client once per server instance, so the auth token is reused. */
export function getSheetsClient() {
  if (testClient) return Promise.resolve(testClient);
  const email = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL;
  const key = process.env.GOOGLE_PRIVATE_KEY?.replace(/\\n/g, '\n');
  if (!email || !key) {
    throw new Error(
      'Google service account not configured: GOOGLE_SERVICE_ACCOUNT_EMAIL and GOOGLE_PRIVATE_KEY are required'
    );
  }
  if (!clientPromise) {
    clientPromise = import('googleapis')
      .then(({ google }) => {
        const auth = new google.auth.JWT({
          email,
          key,
          scopes: ['https://www.googleapis.com/auth/spreadsheets'],
        });
        return google.sheets({ version: 'v4', auth });
      })
      .catch((err) => {
        clientPromise = null; // let the next request try again
        throw err;
      });
  }
  return clientPromise;
}

/** A1 range for a whole tab, quoted so names with spaces work. */
export function tabRange(tab) {
  return `'${String(tab).replace(/'/g, "''")}'`;
}

/**
 * Read several whole tabs in one request. Returns an array of row arrays, in the
 * order asked. Throws if the request fails (a missing tab fails the whole call).
 *
 * renderOption: 'FORMATTED_VALUE' (text as shown in the sheet) or 'UNFORMATTED_VALUE'
 * (raw numbers, so "$150.00" reads as 150).
 */
export async function batchReadTabs(spreadsheetId, tabs, renderOption = 'FORMATTED_VALUE') {
  const sheets = await getSheetsClient();
  const res = await sheets.spreadsheets.values.batchGet({
    spreadsheetId,
    ranges: tabs.map(tabRange),
    valueRenderOption: renderOption,
    dateTimeRenderOption: 'FORMATTED_STRING',
  });
  const ranges = res.data.valueRanges || [];
  if (ranges.length !== tabs.length) {
    throw new Error(`Sheets returned ${ranges.length} ranges for ${tabs.length} tabs`);
  }
  return ranges.map((r) => r.values || []);
}

/** Read one whole tab. Throws on failure. */
export async function readTab(spreadsheetId, tab, renderOption = 'FORMATTED_VALUE') {
  const [rows] = await batchReadTabs(spreadsheetId, [tab], renderOption);
  return rows;
}

/**
 * Turn sheet rows into objects keyed by the header in row 1.
 *
 * Keeps the old public-link reader's rules: blank cells read as null, short rows (the API drops
 * trailing blanks) are padded to the header width, and when two columns share a
 * label a later non-blank value wins over an earlier one but a blank never
 * overwrites a value.
 */
export function rowsToObjects(rows) {
  if (!Array.isArray(rows) || rows.length === 0) return [];
  const header = rows[0].map((h) => String(h ?? '').trim());
  const out = [];
  for (let r = 1; r < rows.length; r++) {
    const row = rows[r] || [];
    const obj = {};
    for (let i = 0; i < header.length; i++) {
      const label = header[i];
      if (!label) continue;
      const raw = i < row.length ? row[i] : null;
      const val = raw === '' || raw === undefined ? null : raw;
      if (val !== null || !(label in obj)) obj[label] = val;
    }
    out.push(obj);
  }
  return out;
}
