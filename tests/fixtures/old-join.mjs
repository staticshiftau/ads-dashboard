// The joining code as it was INLINE in the web code at commit 1497fe0, before it moved to
// src/lib/report.js. Kept only so tests/report.test.mjs can prove old and new give the
// same answer on the same inputs. Do not import this from the app, and do not tidy it:
// each body is a verbatim copy.
//
//   oldRouteClientResult  src/app/api/verdicts/route.js, the body of wanted.map(async (client) => ...)
//   oldReplacementCount   src/app/page.js, replacementCount(slug)
//   oldClientPageBlock    src/app/client/[slug]/page.js, cplTarget to zeroLeadAds
//
// The only changes: what the route awaited from Meta, and what the pages read from React
// state, arrive as arguments.
import {
  processLeads,
  filterLeadsByDays,
  filterLeadsByDateRange,
} from '../../src/lib/leads.js';
import { buildCampaignReports } from '../../src/lib/verdict.js';
import { adsNeedingReplacement, replacementSpendFloor } from '../../src/lib/adGroups.js';

export function oldRouteClientResult({
  client,
  settingsResult,
  leadsResult,
  // In the route these four came from one await of the Meta reads, after the checks below.
  rows,
  statusMap,
  campaignsMeta,
  adSets,
  since,
  until,
  days,
  rangeDays,
  today,
}) {
      const base = { client: { name: client.name, slug: client.slug }, campaigns: [], warningCount: 0, unmatchedLeads: 0 };

      if (!client.fbAdAccountId) return { ...base, state: 'no_account' };

      if (settingsResult.status !== 'fulfilled') {
        return { ...base, state: 'targets_unavailable', message: settingsResult.reason?.message };
      }
      if (leadsResult.status !== 'fulfilled' || leadsResult.value.tabStatus[client.slug] !== 'ok') {
        return { ...base, state: 'leads_unavailable' };
      }

      if (!rows || !campaignsMeta) return { ...base, state: 'meta_unavailable' };

      let leads = processLeads(leadsResult.value.leads).filter((l) => l.clientSlug === client.slug);
      leads = since && until ? filterLeadsByDateRange(leads, since, until) : filterLeadsByDays(leads, days);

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

export function oldReplacementCount({ slug, data, history, verdicts }) {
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

export function oldClientPageBlock({ history, verdicts }) {
  const cplTarget = verdicts?.targets?.cpl;
  const replaceFloor = replacementSpendFloor(cplTarget);
  const replaceState =
    history.status === 'error' ? 'error' : history.status === 'ok' && verdicts ? 'ok' : 'loading';
  const zeroLeadAds =
    replaceState === 'ok' ? adsNeedingReplacement(history.ads, history.leads, cplTarget) : [];
  return { cplTarget, replaceFloor, replaceState, zeroLeadAds };
}

// ---------------------------------------------------------------------------------
// Second move (same commit, 1497fe0): the date range worked out in /api/verdicts, and
// the shaping of each client's ads in /api/campaigns (fetchClientAds).
//
//   oldRangeDaysAndToday  src/app/api/verdicts/route.js, rangeDays and today
//   oldFetchClientAds     src/app/api/campaigns/route.js, fetchClientAds without its await
// ---------------------------------------------------------------------------------
import { aggregateAds, getClientSummary } from '../../src/lib/sheets.js';
import { applyMetaStatuses, getNewAdsFromMeta } from '../../src/lib/meta.js';
import { toBrowserLead } from '../../src/lib/leads.js';

export function oldRangeDaysAndToday({ since, until, days }) {
  const rangeDays =
    since && until
      ? Math.round((new Date(`${until}T00:00:00Z`) - new Date(`${since}T00:00:00Z`)) / 86400000) + 1
      : days;
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Australia/Sydney' });
  return { rangeDays, today };
}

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

// In the route, rows, statusMap and adSets came from one await of the Meta reads, after
// the no-account check.
export function oldFetchClientAds({ client, rows, statusMap, adSets }) {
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

// ---------------------------------------------------------------------------------
// The dashboard's whole path for one client, as the web code ran it at 1497fe0, for
// checking buildClientCheck. The four old functions above do the work. Between them sit
// the lines of the routes and the two pages that are still web code, copied here with
// fetch() and setHistory() taken out: each response is passed through JSON, as it is on
// its way to the browser.
//
// Inputs are named as buildClientCheck names them.
// ---------------------------------------------------------------------------------
const overHttp = (v) => JSON.parse(JSON.stringify(v));

// src/app/api/leads/route.js, steps 1 to 5 and the fields of the answer the pages read.
// A tracker read that throws is the route's catch: a 500, so `ok: false`.
function oldLeadsRoute({ allLeadsWithStatus, slug, since, until, days }) {
  if (allLeadsWithStatus.status !== 'fulfilled') return { ok: false, json: null };
  const { leads: rawLeads, tabStatus, tabUnreadable } = allLeadsWithStatus.value;

    // 2. Process leads (clientSlug comes from sheet tab config)
    let leads = processLeads(rawLeads);

    // 4. Filter by date range
    if (since && until) {
      leads = filterLeadsByDateRange(leads, since, until);
    } else {
      leads = filterLeadsByDays(leads, days);
    }

    // 5. Filter by client if requested
    if (slug) {
      leads = leads.filter((l) => l.clientSlug === slug);
    }

  return { ok: true, json: overHttp({ leads: leads.map(toBrowserLead), tabStatus, tabUnreadable }) };
}

export function oldDashboardForClient({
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
}) {
  const slug = client.slug;
  const HISTORY_DAYS = 365;

  // GET /api/verdicts?client=slug
  const { rangeDays, today } = oldRangeDaysAndToday({ since, until, days });
  const verdicts = overHttp(
    oldRouteClientResult({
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
    })
  );

  // GET /api/campaigns for the range on screen, and for the last 12 months.
  const nowRes = { ok: true, json: overHttp(oldFetchClientAds({ client, rows: metaInsights, statusMap: metaAdStatuses, adSets: metaAdSets })) };
  const pastRes = { ok: true, json: overHttp(oldFetchClientAds({ client, rows: metaInsightsHistory, statusMap: metaAdStatuses, adSets: metaAdSets })) };

  // ----- src/app/client/[slug]/page.js: fetchData, then fetchHistory -----
  let history;
  {
    const adsJson = nowRes.json;
        if ((adsJson.summary?.activeAds || 0) > 0) {
          // fetchHistory()
          const adsRes = pastRes;
          const leadsRes = oldLeadsRoute({ allLeadsWithStatus, slug, days: HISTORY_DAYS });
          try {
      if (!adsRes.ok || !leadsRes.ok) throw new Error('history unavailable');
      const adsJson = adsRes.json;
      const leadsJson = leadsRes.json;
      if (adsJson.metaStatus === 'error' || leadsJson.tabStatus?.[slug] !== 'ok') {
        throw new Error('history unavailable');
      }
      history = { status: 'ok', ads: adsJson.ads || [], leads: leadsJson.leads || [] };
          } catch {
      history = { status: 'error' };
          }
        }
        else history = { status: 'ok', ads: [], leads: [] };
  }
  const { replaceState, zeroLeadAds } = oldClientPageBlock({ history, verdicts });

  // ----- src/app/page.js: fetchData, then fetchHistory, then replacementCount -----
  const data = [nowRes.json];
  let overviewHistory;
  {
    const clientsNow = data;
      const running = clientsNow.filter((d) => (d.summary?.activeAds || 0) > 0);
      if (running.length === 0) overviewHistory = { clients: [], leads: null };
      else {
        const leadsRes = oldLeadsRoute({ allLeadsWithStatus, slug: null, days: 365 });
        const adsRes = running.map(() => pastRes);
      const clients = [];
      for (const res of adsRes) if (res.ok) clients.push(res.json);
      overviewHistory = { clients, leads: leadsRes.ok ? leadsRes.json : null };
      }
  }
  const count = oldReplacementCount({ slug, data, history: overviewHistory, verdicts: { [slug]: verdicts } });

  return { verdictReport: verdicts, replacement: { state: replaceState, ads: zeroLeadAds, count } };
}
