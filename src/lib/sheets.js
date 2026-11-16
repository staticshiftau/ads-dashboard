/**
 * Shapes Meta daily insight rows into per-ad and per-client summaries.
 * (The old public-link sheet reader that lived here was removed in Slice 1. Sheet reads go
 * through src/lib/google.js.)
 */

/**
 * Aggregate raw daily rows into per-ad summaries
 */
export function aggregateAds(rows) {
  const adMap = {};

  rows.forEach((row) => {
    // Use Ad ID as key when available (Meta API), fall back to name (Google Sheets)
    const key = row['Ad ID'] || row['Ad Name'] || 'Unknown';
    if (!adMap[key]) {
      adMap[key] = {
        adName: row['Ad Name'] || 'Unknown',
        adId: row['Ad ID'] || null,
        campaignName: row['Campaign Name'] || '',
        adSetName: row['Ad Set Name'] || '',
        status: row['Status'] || '',
        totalSpend: 0,
        totalLeads: 0,
        totalImpressions: 0,
        totalClicks: 0,
        totalLinkClicks: 0,
        days: 0,
        dates: [],
        dailyData: [],
      };
    }
    const ad = adMap[key];
    ad.totalSpend += Number(row['Spend']) || 0;
    ad.totalLeads += Number(row['Leads']) || 0;
    ad.totalImpressions += Number(row['Impressions']) || 0;
    ad.totalClicks += Number(row['Clicks']) || 0;
    ad.totalLinkClicks += Number(row['Link Clicks']) || 0;
    ad.days++;
    ad.dates.push(row['Date']);
    ad.dailyData.push({
      date: row['Date'],
      spend: Number(row['Spend']) || 0,
      leads: Number(row['Leads']) || 0,
      impressions: Number(row['Impressions']) || 0,
      clicks: Number(row['Clicks']) || 0,
      linkClicks: Number(row['Link Clicks']) || 0,
      cpl: Number(row['CPL']) || 0,
      cpm: Number(row['CPM']) || 0,
      cpc: Number(row['CPC']) || 0,
      costPerLinkClick: Number(row['Cost Per Link Click']) || 0,
    });
    // Keep most recent status
    if (row['Status']) ad.status = row['Status'];
  });

  return Object.values(adMap).map((ad) => ({
    ...ad,
    cpl: ad.totalLeads > 0 ? ad.totalSpend / ad.totalLeads : 0,
    costPerLinkClick:
      ad.totalLinkClicks > 0 ? ad.totalSpend / ad.totalLinkClicks : 0,
    cpm:
      ad.totalImpressions > 0
        ? (ad.totalSpend / ad.totalImpressions) * 1000
        : 0,
    dailyData: ad.dailyData.sort((a, b) => a.date.localeCompare(b.date)),
  }));
}

/**
 * Get summary stats for a client from their rows
 */
export function getClientSummary(rows) {
  const totalSpend = rows.reduce((s, r) => s + (Number(r['Spend']) || 0), 0);
  const totalLeads = rows.reduce((s, r) => s + (Number(r['Leads']) || 0), 0);
  const totalImpressions = rows.reduce(
    (s, r) => s + (Number(r['Impressions']) || 0),
    0
  );
  const totalClicks = rows.reduce(
    (s, r) => s + (Number(r['Clicks']) || 0),
    0
  );
  const totalLinkClicks = rows.reduce(
    (s, r) => s + (Number(r['Link Clicks']) || 0),
    0
  );
  const uniqueAds = new Set(rows.map((r) => r['Ad Name'])).size;
  const uniqueDates = [...new Set(rows.map((r) => r['Date']))].sort();
  const dateRange =
    uniqueDates.length > 0
      ? { from: uniqueDates[0], to: uniqueDates[uniqueDates.length - 1] }
      : null;

  return {
    totalSpend,
    totalLeads,
    totalImpressions,
    totalClicks,
    totalLinkClicks,
    cpl: totalLeads > 0 ? totalSpend / totalLeads : 0,
    uniqueAds,
    dateRange,
    totalRows: rows.length,
  };
}

/**
 * Get data from the last N calendar days (not N unique dates in the sheet).
 * This ensures 7d/14d/30d filters match actual calendar dates.
 */
export function getLastNDays(rows, n = 7) {
  const today = new Date();
  const cutoff = new Date(today);
  cutoff.setDate(cutoff.getDate() - n);
  const cutoffStr = cutoff.toISOString().split('T')[0]; // "YYYY-MM-DD"

  return rows.filter((r) => r['Date'] >= cutoffStr);
}
