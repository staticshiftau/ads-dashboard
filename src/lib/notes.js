import { LEADS_TRACKER_ID, getSheetsClient, readTab, rowsToObjects } from './google.js';

// Same spreadsheet as the leads tracker, a different tab ("Notes")
const NOTES_TAB = 'Notes';

/**
 * Fetch campaign notes from the "Notes" tab in the leads tracker sheet, through the
 * service account.
 *
 * Sheet structure: Tab "Notes", columns: Date | Client | Note
 * - Date: stored as D/M/YYYY text (e.g. "24/3/2026")
 * - Client: client slug (e.g. "nine-advisory")
 * - Note: free-text log entry
 *
 * A failed read THROWS (Slice 1, AC13). It used to return an empty list, which made
 * "notes could not load" look the same as "no notes".
 */
export async function fetchNotes(clientSlug) {
  const rows = await readTab(LEADS_TRACKER_ID, NOTES_TAB, 'FORMATTED_VALUE');
  const header = (rows[0] || []).map((h) => String(h ?? '').trim());
  if (rows.length > 0 && (!header.includes('Client') || !header.includes('Note'))) {
    throw new Error('Notes tab is missing its Client or Note header');
  }

  const notes = rowsToObjects(rows)
    .filter((row) => !clientSlug || row.Client === clientSlug)
    .map((row) => ({
      date: row.Date || '',
      client: row.Client || '',
      note: row.Note || '',
    }));

  // Newest first (the sheet appends to the bottom)
  return notes.reverse();
}

/**
 * Append a new note to the "Notes" tab in the leads tracker sheet.
 * Requires the Google service account.
 */
export async function appendNote({ client, date, note }) {
  const sheets = await getSheetsClient();
  await sheets.spreadsheets.values.append({
    spreadsheetId: LEADS_TRACKER_ID,
    range: `${NOTES_TAB}!A:C`,
    valueInputOption: 'USER_ENTERED',
    requestBody: {
      values: [[date, client, note]],
    },
  });
}
