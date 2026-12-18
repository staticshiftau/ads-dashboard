/**
 * Meta Marketing API integration.
 * Fetches ad performance data and statuses directly from Meta Graph API v24.0.
 */

import { lastNDates } from './dates.js';

const META_API_VERSION = 'v24.0';
const META_BASE_URL = `https://graph.facebook.com/${META_API_VERSION}`;

// In-memory caches
const insightsCache = {};
const statusCache = {};
const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes

/**
 * Form leads from a Meta actions array: `onsite_conversion.lead_grouped`, else
 * `leadgen.other`, else 0. Never plain `lead`, which adds pixel Lead events on top
 * (Nine's older ads fire both, so `lead` double-counts: 93 against 78 form leads over
 * 90 days to 15 Dec 2026). Ruled by Karl, 15 Dec 2026.
 */
const FORM_LEAD_TYPES = ['onsite_conversion.lead_grouped', 'leadgen.other'];
export function getLeads(actions) {
  if (!actions || !Array.isArray(actions)) return 0;
  for (const type of FORM_LEAD_TYPES) {
    const found = actions.find((a) => a.action_type === type);
    if (found) return parseFloat(found.value) || 0;
  }
  return 0;
}

/**
 * Extract link click count from Meta actions array.
 */
function getLinkClicks(actions) {
  if (!actions || !Array.isArray(actions)) return 0;
  const lc = actions.find((a) => a.action_type === 'link_click');
  return lc ? parseFloat(lc.value) : 0;
}

/**
 * Map Meta's effective_status to display-friendly values.
 */
function mapMetaStatus(metaStatus) {
  const mapping = {
    ACTIVE: 'ACTIVE',
    PAUSED: 'PAUSED',
    CAMPAIGN_PAUSED: 'PAUSED',
    ADSET_PAUSED: 'PAUSED',
    DELETED: 'ARCHIVED',
    ARCHIVED: 'ARCHIVED',
    DISAPPROVED: 'DISAPPROVED',
    PENDING_REVIEW: 'IN REVIEW',
    PREAPPROVED: 'IN REVIEW',
    PENDING_BILLING_INFO: 'BILLING ISSUE',
    WITH_ISSUES: 'WITH_ISSUES',
    IN_PROCESS: 'PROCESSING',
  };
  return mapping[metaStatus] || metaStatus;
}

/**
 * Meta's effective_status in plain words, for the ad set view. Unknown or missing
 * means the status could not be read: never shown as "Off".
 */
const STATUS_WORDS = {
  ACTIVE: 'Active',
  PAUSED: 'Off',
  CAMPAIGN_PAUSED: 'Off (campaign)',
  ADSET_PAUSED: 'Off (ad set)',
  ARCHIVED: 'Archived',
  DELETED: 'Deleted',
  DISAPPROVED: 'Disapproved',
  PENDING_REVIEW: 'In review',
  PREAPPROVED: 'In review',
  PENDING_BILLING_INFO: 'Billing issue',
  WITH_ISSUES: 'With issues',
  IN_PROCESS: 'Processing',
};
export function statusWords(metaStatus) {
  if (!metaStatus) return 'Unknown';
  if (STATUS_WORDS[metaStatus]) return STATUS_WORDS[metaStatus];
  const words = String(metaStatus).toLowerCase().replace(/_/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * Fetch paginated data from Meta API.
 */
async function fetchAllPages(url) {
  const results = [];
  let nextUrl = url;

  while (nextUrl) {
    const res = await fetch(nextUrl, {
      signal: AbortSignal.timeout(15000),
    });

    if (!res.ok) {
      const errorBody = await res.text();
      console.error(`[meta.js] Meta API error: ${res.status}`, errorBody);
      return null;
    }

    const json = await res.json();
    if (json.data) {
      results.push(...json.data);
    }
    nextUrl = json.paging?.next || null;
  }

  return results;
}

/**
 * Ask Meta for one client's campaigns only (shared ad accounts). Meta's CONTAIN may be
 * looser than ours, so callers still filter exactly on what comes back.
 */
function campaignFilterParam(campaignFilter) {
  if (!campaignFilter) return '';
  return `&filtering=${encodeURIComponent(
    JSON.stringify([{ field: 'campaign.name', operator: 'CONTAIN', value: campaignFilter }])
  )}`;
}

// A 4:5 still big enough to open large. Image ads also return the full-size image.
const CREATIVE_FIELDS =
  'creative.thumbnail_width(540).thumbnail_height(675){thumbnail_url,image_url,video_id,object_type,asset_feed_spec{videos}}';

/**
 * Picture of an ad from its Meta creative. A video ad has a still frame only.
 * The links expire after a few days, so they are for showing now, never for storing.
 */
export function pictureFields(creative) {
  return {
    thumbnailUrl: creative?.thumbnail_url || null,
    imageUrl: creative?.image_url || null,
    // A video can sit in three places: the creative itself, its type, or (when the ad has
    // a different video per placement) the asset feed.
    isVideo:
      !!creative?.video_id ||
      creative?.object_type === 'VIDEO' ||
      (creative?.asset_feed_spec?.videos?.length || 0) > 0,
  };
}

/**
 * Fetch ad statuses for a given Meta ad account.
 * Returns a Map of ad_id -> { name, effectiveStatus, campaignName }.
 * If campaignFilter is set, only ads whose campaign name contains that string are included.
 */
export async function fetchMetaAdStatuses(adAccountId, campaignFilter = null, { fresh = false } = {}) {
  const token = process.env.META_ACCESS_TOKEN;
  if (!token || !adAccountId) return null;

  const cacheKey = `${adAccountId}_${campaignFilter || 'all'}`;
  const cached = statusCache[cacheKey];
  // `fresh` skips the cache so an ad paused a moment ago shows as paused (Refresh button).
  if (!fresh && cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
    return cached.data;
  }

  // Ask Meta for the client's campaigns only. Ange's account holds over 6,500 ads: unfiltered,
  // this call took 16 seconds, and 88 with pictures (measured 19 Nov 2026). Meta's CONTAIN
  // may be looser than ours, so the exact filter below still runs.
  const filtering = campaignFilterParam(campaignFilter);
  const base = `${META_BASE_URL}/${adAccountId}/ads?limit=500&access_token=${token}${filtering}&fields=id,name,effective_status,campaign{id,name},adset{id}`;
  // The ad picture rides on this call (no extra request). If Meta refuses the creative
  // fields, ask again without them: statuses must never depend on pictures.
  let ads = await fetchAllPages(`${base},${CREATIVE_FIELDS}`);
  if (!ads) ads = await fetchAllPages(base);
  if (!ads) return null;

  const statusMap = new Map();
  for (const ad of ads) {
    const campaignName = ad.campaign?.name || '';
    if (campaignFilter && !campaignName.includes(campaignFilter)) continue;
    statusMap.set(ad.id, {
      name: ad.name,
      effectiveStatus: ad.effective_status,
      campaignName,
      campaignId: ad.campaign?.id || null,
      adSetId: ad.adset?.id || null,
      ...pictureFields(ad.creative),
    });
  }

  statusCache[cacheKey] = { data: statusMap, timestamp: Date.now() };
  return statusMap;
}

/**
 * Fetch every campaign in an ad account with its start time and status.
 * Returns { [campaignId]: { name, startTime, effectiveStatus } }, or null if Meta could
 * not be read. Read-only.
 *
 * The /campaigns edge leaves archived campaigns out unless asked, so the status filter
 * names them (Slice 1, AC15). Meta refuses DELETED in this filter, so a deleted campaign
 * comes back with no status and keeps its warnings (the safe side).
 */
const CAMPAIGN_STATUSES = ['ACTIVE', 'PAUSED', 'ARCHIVED', 'IN_PROCESS', 'WITH_ISSUES'];
const campaignCache = {};
export async function fetchMetaCampaigns(adAccountId, { fresh = false } = {}) {
  const token = process.env.META_ACCESS_TOKEN;
  if (!token || !adAccountId) return null;

  const cached = campaignCache[adAccountId];
  if (!fresh && cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
    return cached.data;
  }

  const statuses = encodeURIComponent(JSON.stringify(CAMPAIGN_STATUSES));
  const url =
    `${META_BASE_URL}/${adAccountId}/campaigns?fields=id,name,start_time,effective_status` +
    `&effective_status=${statuses}&limit=500&access_token=${token}`;
  const campaigns = await fetchAllPages(url);
  if (!campaigns) return null;

  const data = {};
  for (const c of campaigns) {
    data[c.id] = {
      name: c.name,
      startTime: c.start_time || null,
      effectiveStatus: c.effective_status || null,
    };
  }
  campaignCache[adAccountId] = { data, timestamp: Date.now() };
  return data;
}

/**
 * Every ad set for a client: name, status, budgets (in dollars, Meta sends cents) and
 * the campaign's budget when the campaign holds it. Returns a Map of ad set id to
 * details, or null if Meta could not be read. Never throws: a timeout here must not take
 * the verdict panel down (ad set view spec, P2). Read-only.
 */
const adSetCache = {};
const dollars = (v) => {
  const n = Number(v);
  return isFinite(n) && n > 0 ? n / 100 : null;
};
export async function fetchMetaAdSets(adAccountId, campaignFilter = null, { fresh = false } = {}) {
  const token = process.env.META_ACCESS_TOKEN;
  if (!token || !adAccountId) return null;

  const cacheKey = `${adAccountId}_${campaignFilter || 'all'}`;
  const cached = adSetCache[cacheKey];
  if (!fresh && cached && Date.now() - cached.timestamp < CACHE_TTL_MS) return cached.data;

  try {
    const url =
      `${META_BASE_URL}/${adAccountId}/adsets?limit=500&access_token=${token}${campaignFilterParam(campaignFilter)}` +
      `&fields=id,name,effective_status,daily_budget,lifetime_budget,campaign{id,name,daily_budget,lifetime_budget}`;
    const sets = await fetchAllPages(url);
    if (!sets) return null;

    const data = new Map();
    for (const s of sets) {
      if (campaignFilter && !(s.campaign?.name || '').includes(campaignFilter)) continue;
      data.set(s.id, {
        id: s.id,
        name: s.name,
        campaignId: s.campaign?.id || null,
        effectiveStatus: s.effective_status || null,
        statusLabel: statusWords(s.effective_status),
        dailyBudget: dollars(s.daily_budget),
        lifetimeBudget: dollars(s.lifetime_budget),
        campaignDailyBudget: dollars(s.campaign?.daily_budget),
        campaignLifetimeBudget: dollars(s.campaign?.lifetime_budget),
      });
    }
    adSetCache[cacheKey] = { data, timestamp: Date.now() };
    return data;
  } catch (err) {
    console.error('[meta.js] ad set read failed', err?.message || err);
    return null;
  }
}

/**
 * The ad account's currency code (e.g. "AUD", "NZD"), or null. Read-only.
 */
const currencyCache = {};
export async function fetchAccountCurrency(adAccountId) {
  const token = process.env.META_ACCESS_TOKEN;
  if (!token || !adAccountId) return null;
  if (currencyCache[adAccountId]) return currencyCache[adAccountId];
  try {
    const res = await fetch(
      `${META_BASE_URL}/${adAccountId}?fields=currency&access_token=${token}`,
      { signal: AbortSignal.timeout(10000) }
    );
    if (!res.ok) return null;
    const json = await res.json();
    if (json.currency) currencyCache[adAccountId] = json.currency;
    return json.currency || null;
  } catch {
    return null;
  }
}

/**
 * Fetch ad performance insights directly from Meta API.
 * Returns rows in the same format as Google Sheets data.
 */
export async function fetchMetaInsights(adAccountId, days = 30, { since: sinceParam, until: untilParam, campaignFilter, timeZone } = {}) {
  const token = process.env.META_ACCESS_TOKEN;
  if (!token || !adAccountId) return null;

  // Calculate date range — use explicit dates if provided, otherwise fall back to days
  let sinceStr, untilStr;
  if (sinceParam && untilParam) {
    sinceStr = sinceParam;
    untilStr = untilParam;
  } else {
    // N dates ending on the ad account's own today (Karl, 2026-12-18). Meta cuts its days
    // by the account's timezone, so that is the clock to ask in. See dates.js.
    ({ since: sinceStr, until: untilStr } = lastNDates(days, { timeZone }));
  }

  const cacheKey = `${adAccountId}_${sinceStr}_${untilStr}_${campaignFilter || 'all'}`;
  const cached = insightsCache[cacheKey];
  if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
    return cached.data;
  }

  const timeRange = encodeURIComponent(
    JSON.stringify({ since: sinceStr, until: untilStr })
  );

  const baseUrl =
    `${META_BASE_URL}/${adAccountId}/insights` +
    `?level=ad&time_increment=1&limit=500` +
    `&time_range=${timeRange}` +
    // Without this, a 12-month read of Ange's account (6,500 ads) timed out (19 Nov 2026).
    campaignFilterParam(campaignFilter) +
    `&access_token=${token}`;

  // Spend and actions are fetched separately. On some accounts (Ange's, Oct 2026)
  // requesting `actions` in the same call makes Meta report most spend as 0.
  const [metricRows, actionRows] = await Promise.all([
    fetchAllPages(`${baseUrl}&fields=ad_id,ad_name,campaign_id,campaign_name,adset_id,adset_name,spend,impressions,clicks`),
    fetchAllPages(`${baseUrl}&fields=ad_id,actions`),
  ]);
  if (!metricRows || !actionRows) return null;

  const actionsByAdDay = new Map(
    actionRows.map((row) => [`${row.ad_id}|${row.date_start}`, row.actions])
  );
  let data = metricRows.map((row) => ({
    ...row,
    actions: actionsByAdDay.get(`${row.ad_id}|${row.date_start}`),
  }));

  // Only keep rows from campaigns matching the client's filter (e.g. shared ad account)
  if (campaignFilter) {
    data = data.filter((row) => (row.campaign_name || '').includes(campaignFilter));
  }

  // Transform into the format aggregateAds() expects
  const rows = data.map((row) => ({
    Date: row.date_start,
    'Ad Name': row.ad_name,
    'Ad ID': row.ad_id,
    'Campaign Name': row.campaign_name,
    'Campaign ID': row.campaign_id,
    'Ad Set ID': row.adset_id,
    'Ad Set Name': row.adset_name,
    Status: 'ACTIVE', // placeholder — will be overridden by status fetch
    Spend: parseFloat(row.spend) || 0,
    Leads: getLeads(row.actions),
    Impressions: parseInt(row.impressions) || 0,
    Clicks: parseInt(row.clicks) || 0,
    'Link Clicks': getLinkClicks(row.actions),
  }));

  insightsCache[cacheKey] = { data: rows, timestamp: Date.now() };
  return rows;
}

/**
 * Apply real statuses from /ads endpoint to insight rows and aggregated ads.
 * Matches by ad_id — no more name collision issues.
 */
export function applyMetaStatuses(ads, statusMap) {
  if (!statusMap) return ads;

  return ads.map((ad) => {
    // Match by ad ID if available
    if (ad.adId) {
      const info = statusMap.get(ad.adId);
      if (info) {
        return {
          ...ad,
          status: mapMetaStatus(info.effectiveStatus),
          thumbnailUrl: info.thumbnailUrl || null,
          imageUrl: info.imageUrl || null,
          isVideo: !!info.isVideo,
        };
      }
    }

    // Fallback: match by name (for ads without ID)
    for (const [, info] of statusMap) {
      if (info.name === ad.adName) {
        return {
          ...ad,
          status: mapMetaStatus(info.effectiveStatus),
        };
      }
    }

    return ad;
  });
}

/**
 * Get ads from Meta that have a status but no insights data
 * (newly launched ads with no spend yet). Their ad set name comes from the ad set list.
 */
export function getNewAdsFromMeta(statusMap, existingAdIds, adSets = null) {
  if (!statusMap) return [];

  const newAds = [];
  for (const [adId, info] of statusMap) {
    if (existingAdIds.has(adId)) continue;

    const mapped = mapMetaStatus(info.effectiveStatus);
    // Only show active or in-review — skip old archived/deleted
    if (mapped !== 'ACTIVE' && mapped !== 'IN REVIEW' && mapped !== 'PROCESSING')
      continue;

    newAds.push({
      adName: info.name,
      adId: adId,
      campaignName: info.campaignName || '',
      adSetName: (info.adSetId && adSets?.get(info.adSetId)?.name) || '',
      thumbnailUrl: info.thumbnailUrl || null,
      imageUrl: info.imageUrl || null,
      isVideo: !!info.isVideo,
      status: mapped,
      totalSpend: 0,
      totalLeads: 0,
      totalImpressions: 0,
      totalClicks: 0,
      totalLinkClicks: 0,
      days: 0,
      dates: [],
      dailyData: [],
      cpl: 0,
      costPerLinkClick: 0,
      cpm: 0,
    });
  }

  return newAds;
}
