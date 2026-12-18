/**
 * Day ranges, worked out one way for spend and for leads (Karl, 2026-12-18).
 *
 * "The last N days" is N calendar dates ending today, today included as a part day.
 * "Today" is a date in a named timezone, never the UTC date:
 *  - for spend it is the ad account's own timezone, because Meta cuts its days by it
 *    (the same days Ads Manager shows);
 *  - for leads it is Sydney, because every lead is dated by the Sydney date
 *    (parseCreatedDate in leads.js) and so is the weekly metrics sheet.
 *
 * Before this, spend was asked for on the UTC date and covered N + 1 dates, so "3 days"
 * was four dates and, before about 11am in Sydney, today's spend was missing while
 * today's leads were counted.
 *
 * No imports, so this file runs in the browser, in a route and under plain Node.
 */

export const DEFAULT_TIME_ZONE = 'Australia/Sydney';

/** The calendar date (YYYY-MM-DD) in a timezone. A missing or unknown timezone means Sydney. */
export function dateInZone(timeZone = DEFAULT_TIME_ZONE, now = new Date()) {
  try {
    return now.toLocaleDateString('en-CA', { timeZone: timeZone || DEFAULT_TIME_ZONE });
  } catch {
    return now.toLocaleDateString('en-CA', { timeZone: DEFAULT_TIME_ZONE });
  }
}

/** A plain date moved by whole days. Done on the date itself, so daylight saving cannot shift it. */
export function addDays(dateStr, n) {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/**
 * The last N days as { since, until }: N dates ending on today's date in the timezone.
 * A day count that is missing or below 1 is treated as one day.
 */
export function lastNDates(days, { timeZone = DEFAULT_TIME_ZONE, now = new Date() } = {}) {
  const n = Math.max(1, Math.floor(Number(days)) || 1);
  const until = dateInZone(timeZone, now);
  return { since: addDays(until, -(n - 1)), until };
}
