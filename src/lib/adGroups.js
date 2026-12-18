/**
 * Joins Leads Tracker leads to Meta ads, and rolls ads up by copy and format.
 *
 * Pure functions with no imports, so they run in the browser and under `node --test`.
 *
 * The tracker has no ad ID, so leads are matched on names. The rule that matters:
 * a lead is counted against ONE ad or in `unmatched`, never against two. Before this
 * module a same-named copy of an ad in another campaign was handed the same leads
 * (Nine's ad table showed 93 leads against 82 in the tracker, Nov 2026).
 */

const tidy = (s) => (typeof s === 'string' ? s.trim().replace(/\s+/g, ' ') : '');

const PIPELINE_FLAGS = [
  ['qualifiedLeads', 'qualified'],
  ['pickedUp', 'pickedUp'],
  ['meetings', 'meetingBooked'],
  ['qualifiedMeetings', 'qualifiedMeeting'],
  ['strategyCalls', 'strategyCall'],
  ['closed', 'closed'],
];

function emptyCounts() {
  const c = { totalLeads: 0 };
  for (const [field] of PIPELINE_FLAGS) c[field] = 0;
  return c;
}

function addLead(counts, lead) {
  counts.totalLeads++;
  for (const [field, flag] of PIPELINE_FLAGS) if (lead[flag]) counts[field]++;
}

/** Ratios always come from totals. `costPerMeeting` keeps its old meaning (qualified). */
function withRatios(row) {
  const spend = row.totalSpend || 0;
  const per = (n) => (n > 0 ? spend / n : 0);
  return {
    ...row,
    cpl: per(row.totalLeads),
    costPerBookedMeeting: per(row.meetings),
    costPerQualifiedMeeting: per(row.qualifiedMeetings),
    costPerMeeting: per(row.qualifiedMeetings),
  };
}

/** Lowercased words of a name, punctuation dropped, for the renamed-ad check. */
function wordsOf(name) {
  return String(name || '').toLowerCase().split(/[^a-z0-9+&']+/).filter(Boolean);
}

/** The tied ad with the most spend in the range wins; ad ID settles an exact tie. */
function pickBySpend(candidates) {
  return candidates.reduce((best, c) => {
    const diff = (c.ad.totalSpend || 0) - (best.ad.totalSpend || 0);
    if (diff > 0) return c;
    if (diff === 0 && String(c.ad.adId || '') < String(best.ad.adId || '')) return c;
    return best;
  });
}

/**
 * Give each lead to at most one Meta ad.
 *
 *   (a) same campaign, ad set and ad name (ad set not blank on either side)
 *   (b) same campaign and ad name
 *   (c) same ad name, only when the lead's tracker campaign matches no Meta campaign
 *       in the list: the campaign was renamed in Meta after the lead was written.
 *   (d) same campaign and ad set, the ad set holds exactly one Meta ad, and every word
 *       of the tracker ad name is in that ad's name: the ad was renamed in Meta by
 *       adding words after the lead was written (ExecLenz, 4 Dec 2026).
 *
 * Returns { ads, unmatched }. `ads` is the same list, in the same order, with lead and
 * meeting counts added. `unmatched` is never part of `ads`.
 */
export function matchLeadsToAds(ads, leads) {
  const slots = (ads || []).map((ad) => ({
    ad,
    name: tidy(ad.adName),
    campaign: tidy(ad.campaignName),
    adSet: tidy(ad.adSetName),
    leads: [], // { lead, step }
    sharesNameWith: 0,
  }));

  const byName = new Map();
  const metaCampaigns = new Set();
  for (const slot of slots) {
    metaCampaigns.add(slot.campaign);
    if (!byName.has(slot.name)) byName.set(slot.name, []);
    byName.get(slot.name).push(slot);
  }

  const unmatchedLeads = [];

  for (const lead of leads || []) {
    const name = tidy(lead.adName);
    const campaign = tidy(lead.campaignName);
    const adSet = tidy(lead.adSetName);
    const sameName = name ? byName.get(name) || [] : [];

    let step = 'a';
    let candidates = adSet
      ? sameName.filter((s) => s.campaign === campaign && s.adSet && s.adSet === adSet)
      : [];
    if (candidates.length === 0) {
      step = 'b';
      candidates = sameName.filter((s) => s.campaign === campaign);
    }
    if (candidates.length === 0 && !metaCampaigns.has(campaign)) {
      step = 'c';
      candidates = sameName;
    }
    if (candidates.length === 0 && name && adSet) {
      const inSet = slots.filter((s) => s.campaign === campaign && s.adSet === adSet);
      if (inSet.length === 1 && wordsOf(name).every((w) => wordsOf(inSet[0].name).includes(w))) {
        step = 'd';
        candidates = inSet;
      }
    }
    if (candidates.length === 0) {
      unmatchedLeads.push(lead);
      continue;
    }

    if (candidates.length > 1) {
      for (const c of candidates) c.sharesNameWith = Math.max(c.sharesNameWith, candidates.length - 1);
    }
    const winner = candidates.length === 1 ? candidates[0] : pickBySpend(candidates);
    winner.leads.push({ lead, step });
  }

  const outAds = slots.map((slot) => {
    let kept = slot.leads;
    let campaignName = slot.ad.campaignName;
    let adSetName = slot.ad.adSetName;

    const renamed = kept.filter((k) => k.step === 'c');
    if (renamed.length > 0) {
      const trackerCampaigns = new Set(renamed.map((k) => tidy(k.lead.campaignName)));
      if (renamed.length === kept.length && trackerCampaigns.size === 1) {
        // Every lead points at one old campaign name: show the ad there, as before, so
        // the campaign table does not list the same leads under two names.
        campaignName = renamed[0].lead.campaignName || campaignName;
        adSetName = renamed[0].lead.adSetName || adSetName;
      } else {
        // Mixed evidence. Keep Meta's names and do not guess.
        for (const k of renamed) unmatchedLeads.push(k.lead);
        kept = kept.filter((k) => k.step !== 'c');
      }
    }

    const counts = emptyCounts();
    for (const k of kept) addLead(counts, k.lead);

    // When this ad last produced a lead, and what it has spent since. Days are whole
    // days, so spend on the day of the last lead is not counted against the ad.
    const lastLeadDate = kept.reduce(
      (max, k) => (k.lead.createdDate && (max === null || k.lead.createdDate > max) ? k.lead.createdDate : max),
      null
    );
    const spendSinceLastLead =
      lastLeadDate === null
        ? slot.ad.totalSpend || 0
        : (slot.ad.dailyData || [])
            .filter((d) => d.date > lastLeadDate)
            .reduce((sum, d) => sum + (Number(d.spend) || 0), 0);

    return withRatios({
      ...slot.ad,
      campaignName,
      adSetName,
      ...counts,
      lastLeadDate,
      spendSinceLastLead,
      sharesNameWith: slot.sharesNameWith,
    });
  });

  // Unmatched leads, grouped by what the tracker says they came from.
  const unmatched = { ...emptyCounts(), rows: [] };
  const rowIndex = new Map();
  for (const lead of unmatchedLeads) {
    addLead(unmatched, lead);
    const key = `${tidy(lead.campaignName)}|||${tidy(lead.adSetName)}|||${tidy(lead.adName)}`;
    if (!rowIndex.has(key)) {
      const row = {
        campaignName: tidy(lead.campaignName),
        adSetName: tidy(lead.adSetName),
        adName: tidy(lead.adName),
        leads: 0,
        meetings: 0,
        qualifiedMeetings: 0,
      };
      rowIndex.set(key, row);
      unmatched.rows.push(row);
    }
    const row = rowIndex.get(key);
    row.leads++;
    if (lead.meetingBooked) row.meetings++;
    if (lead.qualifiedMeeting) row.qualifiedMeetings++;
  }

  return { ads: outAds, unmatched };
}

// ---------- Ad names ----------

export const FORMAT_NOT_SET = 'Format not set';
export const UNNAMED_AD = 'Unnamed ad';

/** Lower case, every punctuation mark becomes a space, spaces collapsed. */
function toKey(text) {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/**
 * Read copy and format from an ad name shaped `date - hook | format`.
 *
 * The last "|" part is the format; everything before it is the copy. A leading date,
 * a leading "#n" and a trailing " - Copy" are ignored. Near matches are NOT merged
 * (Karl, 2026-11-19): "Agencies - Recover..." is not "Recover...".
 */
export function parseAdName(name) {
  let s = tidy(name);

  let before;
  do {
    before = s;
    s = s.replace(/\s*[-–—]\s*copy(\s*\d+)?$/i, '').trim();
  } while (s !== before);

  s = s.replace(/^\d{1,2}\/\d{1,2}\/(?:\d{4}|\d{2})\s*(?:[-–|]\s*)?/, '');
  s = s.replace(/^#\d+\s*/, '').trim();

  const parts = s
    .split('|')
    .map((p) => p.trim())
    .filter(Boolean);

  if (parts.length === 0) {
    return { copyKey: '', copyText: UNNAMED_AD, formatKey: '', formatText: FORMAT_NOT_SET };
  }
  if (parts.length === 1) {
    return { copyKey: toKey(parts[0]), copyText: parts[0], formatKey: '', formatText: FORMAT_NOT_SET };
  }
  const formatText = parts[parts.length - 1];
  const copyText = parts.slice(0, -1).join(' | ');
  return { copyKey: toKey(copyText), copyText, formatKey: toKey(formatText), formatText };
}

// ---------- Roll-up ----------

const SUM_FIELDS = [
  'totalSpend',
  'totalImpressions',
  'totalClicks',
  'totalLinkClicks',
  'totalLeads',
  'qualifiedLeads',
  'pickedUp',
  'meetings',
  'qualifiedMeetings',
  'strategyCalls',
  'closed',
];

function firstDate(ad) {
  return (ad.dates || []).reduce((min, d) => (min === null || d < min ? d : min), null) || '9999';
}

function summarise(key, level, members) {
  const group = { groupKey: key, level, ads: members };
  for (const f of SUM_FIELDS) group[f] = members.reduce((s, a) => s + (Number(a[f]) || 0), 0);

  // The highest-spend ad names the group; the earliest ad settles a tie.
  const lead = members.reduce((best, a) => {
    const diff = (a.totalSpend || 0) - (best.totalSpend || 0);
    if (diff > 0) return a;
    if (diff === 0 && firstDate(a) < firstDate(best)) return a;
    return best;
  });
  const parsed = lead._parsed;

  const dates = new Set();
  for (const a of members) for (const d of a.dates || []) dates.add(d);
  const activeCount = members.filter((a) => String(a.status || '').toUpperCase() === 'ACTIVE').length;

  Object.assign(group, {
    copyKey: parsed.copyKey,
    copyText: parsed.copyText,
    formatKey: level === 'copyFormat' ? parsed.formatKey : null,
    formatText: level === 'copyFormat' ? parsed.formatText : null,
    adName: level === 'copyFormat' ? `${parsed.copyText} | ${parsed.formatText}` : parsed.copyText,
    adCount: members.length,
    campaignCount: new Set(members.map((a) => tidy(a.campaignName))).size,
    formatCount: new Set(members.map((a) => a._parsed.formatKey)).size,
    activeCount,
    status: activeCount > 0 ? `${activeCount} active` : 'Paused',
    days: dates.size,
    thumbnailUrl: lead.thumbnailUrl || null,
    imageUrl: lead.imageUrl || null,
    isVideo: !!lead.isVideo,
    clientName: lead.clientName,
    clientSlug: lead.clientSlug,
  });
  group.costPerLinkClick = group.totalLinkClicks > 0 ? group.totalSpend / group.totalLinkClicks : 0;
  return withRatios(group);
}

function strip(group) {
  return { ...group, ads: group.ads.map(({ _parsed, ...ad }) => ad) };
}

/**
 * Group matched ads across campaigns.
 *   level 'copyFormat': one row per copy and format.
 *   level 'copy':       one row per copy, with `formats` holding its copy-and-format rows.
 * Totals are sums of the ads; ratios are worked out again from the totals.
 */
export function rollUpAds(ads, level) {
  const tagged = (ads || []).map((ad) => ({ ...ad, _parsed: parseAdName(ad.adName) }));

  const bucket = (list, keyOf) => {
    const map = new Map();
    for (const ad of list) {
      const key = keyOf(ad);
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(ad);
    }
    return map;
  };

  if (level === 'copy') {
    return [...bucket(tagged, (a) => a._parsed.copyKey)].map(([copyKey, members]) => {
      const group = summarise(`copy:${copyKey}`, 'copy', members);
      group.formats = [...bucket(members, (a) => a._parsed.formatKey)].map(([formatKey, inFormat]) =>
        strip(summarise(`copy:${copyKey}|format:${formatKey}`, 'copyFormat', inFormat))
      );
      return strip(group);
    });
  }

  return [...bucket(tagged, (a) => `${a._parsed.copyKey}|format:${a._parsed.formatKey}`)].map(
    ([key, members]) => strip(summarise(`copy:${key}`, 'copyFormat', members))
  );
}

// ---------- Need Replacement ----------

// $100 since 18 Dec 2026 (Karl), the same default the no-leads alert uses. It was $50.
export const DEFAULT_CPL_FOR_REPLACEMENT = 100;
const REPLACEMENT_MULTIPLE = 2;

/**
 * How much an ad may spend without a lead before it is worth replacing: double the
 * client's cost-per-lead target, or double the $100 default when no target is set.
 */
export function replacementSpendFloor(cplTarget) {
  const target = Number(cplTarget);
  const cpl = Number.isFinite(target) && target > 0 ? target : DEFAULT_CPL_FOR_REPLACEMENT;
  return REPLACEMENT_MULTIPLE * cpl;
}

/**
 * An ad belongs under "Need Replacement" when it is still running and has spent more
 * than double the cost-per-lead target since its last lead (Karl, 2026-11-19).
 *
 * - An ad already switched off needs no action.
 * - An ad that has barely spent has not had a chance.
 * - An ad that produced leads earlier still qualifies once it has gone quiet.
 *
 * "Since its last lead" is within the date range on screen: a lead from before the
 * range is not seen, so on a short range the whole range's spend counts.
 */
export function needsReplacement(ad, cplTarget) {
  if (String(ad?.status || '').toUpperCase() !== 'ACTIVE') return false;
  const spent = ad?.spendSinceLastLead ?? ad?.totalSpend ?? 0;
  return spent > replacementSpendFloor(cplTarget);
}

/**
 * The "Need Replacement" list. Pass the ad's WHOLE history (the last 12 months of ads
 * and leads), not the date range on screen: whether an ad has gone quiet is a fact
 * about its life, and a short range would hide the lead it got last week
 * (Karl, 2026-11-19). Sorted by spend since the last lead, highest first.
 */
export function adsNeedingReplacement(ads, leads, cplTarget) {
  return matchLeadsToAds(ads, leads)
    .ads.filter((ad) => needsReplacement(ad, cplTarget))
    .sort((a, b) => b.spendSinceLastLead - a.spendSinceLastLead);
}
