/**
 * The joins of Meta's numbers to the Leads Tracker rows, in one place.
 *
 * Moved here unchanged from the web code (src/app/api/verdicts/route.js, src/app/page.js
 * and src/app/client/[slug]/page.js) so a plain Node job can import the same code the
 * dashboard runs. Every function takes data that has already been fetched. Nothing here
 * fetches, and nothing here changes anything in Meta or the tracker.
 *
 * Imports only the rule files that have no imports of their own (verdict.js, adGroups.js
 * and sheets.js), so this file runs in the browser and under plain Node.
 *
 * It does NOT import leads.js: that file loads the Google client (google.js), which must
 * never reach the browser. The verdict join needs three functions from leads.js, so the
 * caller passes them in as `leadFns` (see buildClientReport).
 *
 * It does NOT import meta.js either: that file holds the Meta fetch code and reads the
 * access token, and both pages import this file. The ad shaping needs two functions from
 * meta.js, so the caller passes them in as `metaFns` (see buildClientAds).
 *
 * Two different joins live here and they are NOT the same rule. Do not merge them.
 *  - Verdicts (buildClientReport): leads join to a campaign by campaign name, then to an
 *    ad by the exact ad name inside that campaign (buildCampaignReports in verdict.js).
 *  - Need Replacement (overviewReplacementCount, clientPageReplacement): leads join to
 *    ads by the tidied names and the four steps of matchLeadsToAds in adGroups.js, over
 *    the ad's last 12 months.
 */

import { buildCampaignReports } from './verdict.js';
import { adsNeedingReplacement, replacementSpendFloor, DEFAULT_CPL_FOR_REPLACEMENT } from './adGroups.js';
import { aggregateAds, getClientSummary } from './sheets.js';

// ---------- The date range (worked out in /api/verdicts) ----------

/**
 * How many days the range covers: both ends counted when since and until (YYYY-MM-DD)
 * are given, otherwise the number of days asked for.
 */
export function reportRangeDays({ since, until, days }) {
  const rangeDays =
    since && until
      ? Math.round((new Date(`${until}T00:00:00Z`) - new Date(`${since}T00:00:00Z`)) / 86400000) + 1
      : days;
  return rangeDays;
}

/** Today's date in Sydney (YYYY-MM-DD). A campaign's age is counted to this day. */
export function sydneyToday() {
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Australia/Sydney' });
  return today;
}

// ---------- Ads as /api/campaigns sends them ----------

const EMPTY_SUMMARY = {
  totalSpend: 0,
  totalLeads: 0,
  totalImpressions: 0,
  totalClicks: 0,
  totalLinkClicks: 0,
  cpl: 0,
  uniqueAds: 0,
  activeAds: 0,
  dateRange: null,
  totalRows: 0,
};

/**
 * A client with no Meta ad account: the empty answer, with no Meta read. Returns null
 * for every other client, which means read Meta and call buildClientAds.
 */
export function clientAdsBeforeMeta(client) {
  // Clients without a Meta ad account return empty data
  if (!client.fbAdAccountId) {
    return {
      client: { name: client.name, slug: client.slug },
      summary: { ...EMPTY_SUMMARY },
      ads: [],
      rawRows: [],
      metaStatus: 'no_account',
      metaFetchedAt: null,
    };
  }
  return null;
}

/**
 * One client's ads with their spend, real statuses and summary. This is the whole
 * per-client answer of /api/campaigns, and what the Need Replacement functions below
 * take as `data`, `history.clients` and `history.ads`.
 *
 * rows, statusMap and adSets are what fetchMetaInsights, fetchMetaAdStatuses and
 * fetchMetaAdSets returned for the client (null when Meta could not be read).
 * metaFns is { applyMetaStatuses, getNewAdsFromMeta } from meta.js.
 */
export function buildClientAds({ client, rows, statusMap, adSets, metaFns }) {
  const early = clientAdsBeforeMeta(client);
  if (early) return early;

  if (!rows) {
    return {
      client: { name: client.name, slug: client.slug },
      summary: { ...EMPTY_SUMMARY },
      ads: [],
      rawRows: [],
      error: 'Failed to fetch from Meta API',
      metaStatus: 'error',
      metaFetchedAt: new Date().toISOString(),
    };
  }

  const { applyMetaStatuses, getNewAdsFromMeta } = metaFns;

  // Aggregate daily rows into per-ad summaries
  let ads = aggregateAds(rows);

  // Apply real statuses from Meta /ads endpoint (matched by ad_id)
  ads = applyMetaStatuses(ads, statusMap);

  // Add newly launched ads that have no insights data yet
  const existingAdIds = new Set(ads.map((a) => a.adId).filter(Boolean));
  const newAds = getNewAdsFromMeta(statusMap, existingAdIds, adSets);
  ads = [...ads, ...newAds];

  const summary = getClientSummary(rows);
  summary.activeAds = ads.filter((a) => a.status === 'ACTIVE').length;

  return {
    client: { name: client.name, slug: client.slug },
    summary,
    ads,
    rawRows: rows,
    metaStatus: 'ok',
    metaFetchedAt: new Date().toISOString(),
  };
}

// ---------- Verdicts (the /api/verdicts join) ----------

/** The empty result every state of a client's verdict report starts from. */
export function emptyClientReport(client) {
  return { client: { name: client.name, slug: client.slug }, campaigns: [], warningCount: 0, unmatchedLeads: 0 };
}

/**
 * The states that are known before Meta is read: no ad account, targets that failed to
 * load, a tracker tab that failed to load. Returns that client's result, or null when
 * Meta should be read and buildClientReport called.
 *
 * A source that fails to load produces a named state for that client. It is never
 * treated as "no leads", "no targets" or "all ads active".
 *
 * settingsResult and leadsResult are the settled results (Promise.allSettled) of
 * readAllSettings() and fetchAllLeadsWithStatus().
 */
export function clientReportBeforeMeta({ client, settingsResult, leadsResult }) {
  const base = emptyClientReport(client);

  if (!client.fbAdAccountId) return { ...base, state: 'no_account' };

  if (settingsResult.status !== 'fulfilled') {
    return { ...base, state: 'targets_unavailable', message: settingsResult.reason?.message };
  }
  if (leadsResult.status !== 'fulfilled' || leadsResult.value.tabStatus[client.slug] !== 'ok') {
    return { ...base, state: 'leads_unavailable' };
  }
  return null;
}

/**
 * One client's verdict report: campaign verdicts, warnings and the warning count.
 * This is the whole per-client answer of /api/verdicts.
 *
 * rows, statusMap, campaignsMeta and adSets are what fetchMetaInsights,
 * fetchMetaAdStatuses, fetchMetaCampaigns and fetchMetaAdSets returned for the client
 * (null when Meta could not be read).
 * since / until (YYYY-MM-DD) or days say which tracker leads are in range.
 * rangeDays and today (the Sydney date, YYYY-MM-DD) are worked out by the caller.
 * leadFns is { processLeads, filterLeadsByDays, filterLeadsByDateRange } from leads.js.
 */
export function buildClientReport({
  client,
  settingsResult,
  leadsResult,
  rows,
  statusMap,
  campaignsMeta,
  adSets,
  since,
  until,
  days,
  rangeDays,
  today,
  leadFns,
}) {
  const early = clientReportBeforeMeta({ client, settingsResult, leadsResult });
  if (early) return early;

  const base = emptyClientReport(client);

  if (!rows || !campaignsMeta) return { ...base, state: 'meta_unavailable' };

  const { processLeads, filterLeadsByDays, filterLeadsByDateRange } = leadFns;
  let leads = processLeads(leadsResult.value.leads).filter((l) => l.clientSlug === client.slug);
  leads = since && until ? filterLeadsByDateRange(leads, since, until) : filterLeadsByDays(leads, days, client.timeZone);

  // Every ad here carries the status Meta itself reported for that ad id.
  const ads = statusMap
    ? [...statusMap.entries()].map(([adId, info]) => ({
        adId,
        adName: info.name,
        campaignId: info.campaignId,
        adSetId: info.adSetId || null,
        status: info.effectiveStatus,
        statusKnown: true,
      }))
    : [];

  const targets = settingsResult.value[client.slug] || {};
  const report = buildCampaignReports({
    rows,
    ads,
    leads,
    campaignsMeta,
    targets,
    rangeDays,
    today,
    statusOk: !!statusMap,
    accountId: client.fbAdAccountId,
    adSets,
  });

  return { ...base, state: 'ok', targets, rangeDays, ...report };
}

// ---------- Need Replacement (the two pages) ----------

/**
 * Overview page: how many of a client's ads need replacing, for the client card.
 * 0 when nothing is running, null when it is not known (still loading, or a read failed):
 * the card then says nothing.
 *
 * data:     the /api/campaigns list for the date range on screen
 * history:  { clients, leads } - the last 12 months of /api/campaigns (per client) and
 *           /api/leads, or null
 * verdicts: { [slug]: verdict report } from /api/verdicts, or null
 */
export function overviewReplacementCount({ slug, data, history, verdicts }) {
  const now = data?.find?.((d) => d.client?.slug === slug);
  if (now?.metaStatus === 'ok' && (now.summary?.activeAds || 0) === 0) return 0;
  const client = history?.clients?.find?.((d) => d.client?.slug === slug);
  const verdict = verdicts?.[slug];
  if (!client || client.metaStatus !== 'ok') return null;
  if (history.leads?.tabStatus?.[slug] !== 'ok' || !verdict) return null;
  const cplTarget = verdict.state === 'ok' ? verdict.targets?.cpl : undefined;
  const leads = (history.leads.leads || []).filter((l) => l.clientSlug === slug);
  return adsNeedingReplacement(client.ads || [], leads, cplTarget).length;
}

/**
 * Client page: the "Need Replacement" list and the figures shown with it.
 *
 * "Need Replacement" is only ads still running that have spent more than double the
 * cost-per-lead target since their last lead. Paused ads and ads that have barely
 * spent are left out; an ad with earlier leads that has gone quiet is included.
 * It reads the ad's whole run (last 12 months), NOT the date picker (Karl, 2026-11-19),
 * and waits for the targets so nothing is flagged against a made-up number.
 *
 * history:  { status: 'loading' | 'ok' | 'error', ads, leads } - the last 12 months
 * verdicts: this client's verdict report from /api/verdicts, or null while it loads
 */
export function clientPageReplacement({ history, verdicts }) {
  const cplTarget = verdicts?.targets?.cpl;
  const replaceFloor = replacementSpendFloor(cplTarget);
  const replaceState =
    history.status === 'error' ? 'error' : history.status === 'ok' && verdicts ? 'ok' : 'loading';
  const zeroLeadAds =
    replaceState === 'ok' ? adsNeedingReplacement(history.ads, history.leads, cplTarget) : [];

  // Why the floor is what it is, for the note on the page (Karl, 2026-12-18):
  //   set       the client's own cost-per-lead target
  //   not_set   the verdict loaded and the client has no cost-per-lead target
  //   not_read  the verdict or the targets could not be read, so the target is not known
  //   loading   the verdict has not arrived yet
  // In the last three the default is used. "Could not read" is never shown as "not set".
  const targetState =
    cplTarget > 0 ? 'set' : !verdicts ? 'loading' : verdicts.state === 'ok' ? 'not_set' : 'not_read';

  return { cplTarget, replaceFloor, replaceState, zeroLeadAds, targetState, defaultCpl: DEFAULT_CPL_FOR_REPLACEMENT };
}

// ---------- For a server job: one client, from fetched inputs to both answers ----------

/**
 * One client's verdict report and Need Replacement answer, worked out the dashboard's
 * way from what the fetch functions returned. Each input is named after the function
 * that produces it (null where Meta could not be read):
 *
 *   allLeadsWithStatus   the settled result (Promise.allSettled) of fetchAllLeadsWithStatus()
 *   allSettings          the settled result of readAllSettings()
 *   metaInsights         fetchMetaInsights(account, days, { since, until, campaignFilter })
 *   metaInsightsHistory  fetchMetaInsights(account, historyDays, { campaignFilter })
 *   metaAdStatuses       fetchMetaAdStatuses(account, campaignFilter)
 *   metaCampaigns        fetchMetaCampaigns(account)
 *   metaAdSets           fetchMetaAdSets(account, campaignFilter)
 *
 * since / until or days are the range for the verdicts (the overview cards use
 * days = 30). historyDays is how far back Need Replacement reads: both pages use 365.
 * leadFns and metaFns are as for buildClientReport and buildClientAds.
 *
 * Returns { verdictReport, replacement: { state, ads, count } }:
 *   verdictReport      what /api/verdicts answers for the client
 *   replacement.state  'ok' or 'error', as the client page has it
 *   replacement.ads    the client page's Need Replacement list
 *   replacement.count  the overview card's count: a number, or null when not known
 *
 * state and ads follow the client page and count follows the overview card. The two
 * pages do not always agree, so read state other than 'ok', or a null count, as
 * "not known". Never read them as zero.
 */
export function buildClientCheck({
  client,
  allLeadsWithStatus,
  allSettings,
  metaInsights,
  metaInsightsHistory,
  metaAdStatuses,
  metaCampaigns,
  metaAdSets,
  since,
  until,
  days,
  historyDays = 365,
  leadFns,
  metaFns,
}) {
  const rangeDays = reportRangeDays({ since, until, days });
  const today = sydneyToday();
  const verdictReport = buildClientReport({
    client,
    settingsResult: allSettings,
    leadsResult: allLeadsWithStatus,
    rows: metaInsights,
    statusMap: metaAdStatuses,
    campaignsMeta: metaCampaigns,
    adSets: metaAdSets,
    since,
    until,
    days,
    rangeDays,
    today,
    leadFns,
  });

  // What /api/campaigns answers for the range on screen, and for the last 12 months.
  const now = buildClientAds({ client, rows: metaInsights, statusMap: metaAdStatuses, adSets: metaAdSets, metaFns });
  const past = buildClientAds({ client, rows: metaInsightsHistory, statusMap: metaAdStatuses, adSets: metaAdSets, metaFns });

  // The next three steps are NOT moved code. They stand in for what still lives in the
  // web code between the fetches and the two page rules, and must be kept in step with it:
  //  1. /api/leads (steps 2 to 5): the client's leads for the last historyDays days.
  //     A failed tracker read is a failed request there, so null here.
  //  2. Both pages read the 12 months only when an ad is running now (fetchHistory).
  //  3. The client page calls the history an error when the 12-month Meta read or the
  //     client's tracker tab failed (fetchHistory in src/app/client/[slug]/page.js).
  let leadsJson = null;
  if (allLeadsWithStatus.status === 'fulfilled') {
    let leads = leadFns.processLeads(allLeadsWithStatus.value.leads);
    leads = leadFns.filterLeadsByDays(leads, historyDays, client.timeZone);
    leads = leads.filter((l) => l.clientSlug === client.slug);
    leadsJson = { leads, tabStatus: allLeadsWithStatus.value.tabStatus };
  }
  const running = (now.summary?.activeAds || 0) > 0;
  let history;
  if (!running) {
    history = { status: 'ok', ads: [], leads: [] };
  } else if (!leadsJson || past.metaStatus === 'error' || leadsJson.tabStatus?.[client.slug] !== 'ok') {
    history = { status: 'error' };
  } else {
    history = { status: 'ok', ads: past.ads || [], leads: leadsJson.leads || [] };
  }

  const { replaceState, zeroLeadAds } = clientPageReplacement({ history, verdicts: verdictReport });
  const count = overviewReplacementCount({
    slug: client.slug,
    data: [now],
    history: { clients: running ? [past] : [], leads: leadsJson },
    verdicts: { [client.slug]: verdictReport },
  });

  return { verdictReport, replacement: { state: replaceState, ads: zeroLeadAds, count } };
}
