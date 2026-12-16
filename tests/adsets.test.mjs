// Ad set view, ad set names on every ad, and Meta form leads only (Dec 2026).
// Spec: project-management/projects/active/ads-dashboard-ad-set-view/tracking.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  getLeads,
  statusWords,
  fetchMetaAdSets,
  fetchMetaAdStatuses,
  getNewAdsFromMeta,
  fetchMetaInsights,
} from '../src/lib/meta.js';
import { buildCampaignReports } from '../src/lib/verdict.js';

process.env.META_ACCESS_TOKEN = 'test-token';

function stubFetch(handler) {
  const calls = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    return handler(String(url), calls.length);
  };
  return { calls, restore: () => (globalThis.fetch = real) };
}
const ok = (data) => ({ ok: true, json: async () => ({ data }), text: async () => '' });
const fail = () => ({ ok: false, status: 400, json: async () => ({}), text: async () => 'bad field' });
const quiet = async (fn) => {
  const real = console.error;
  console.error = () => {};
  try {
    return await fn();
  } finally {
    console.error = real;
  }
};

// --- AC16: form leads only ---
// Nine, "6/11/26 - If you think more revenue will fix your profit problem - STOP", 16 Nov to 15 Dec 2026.
const NINE_ROW = [
  { action_type: 'offsite_complete_registration_add_meta_leads', value: '6' },
  { action_type: 'offsite_search_add_meta_leads', value: '6' },
  { action_type: 'onsite_web_lead', value: '6' },
  { action_type: 'lead', value: '12' },
  { action_type: 'offsite_content_view_add_meta_leads', value: '6' },
  { action_type: 'onsite_conversion.lead_grouped', value: '6' },
  { action_type: 'offsite_conversion.fb_pixel_lead', value: '6' },
  { action_type: 'offsite_lead_add_20_s_calls', value: '6' },
];

test('AC16: Nine row counts 6 form leads, not 12', () => {
  assert.equal(getLeads(NINE_ROW), 6);
  // Order does not matter: plain `lead` first still gives the form figure.
  assert.equal(getLeads([NINE_ROW[3], ...NINE_ROW.filter((_, i) => i !== 3)]), 6);
});

test('AC16: plain lead, pixel lead, registration and contact count as 0', () => {
  assert.equal(
    getLeads([
      { action_type: 'lead', value: '4' },
      { action_type: 'offsite_conversion.fb_pixel_lead', value: '4' },
      { action_type: 'offsite_conversion.fb_pixel_complete_registration', value: '2' },
      { action_type: 'contact_total', value: '1' },
    ]),
    0
  );
  assert.equal(getLeads(undefined), 0);
  assert.equal(getLeads([]), 0);
});

test('AC16: leadgen.other is used when lead_grouped is missing', () => {
  assert.equal(getLeads([{ action_type: 'lead', value: '9' }, { action_type: 'leadgen.other', value: '3' }]), 3);
  assert.equal(
    getLeads([{ action_type: 'leadgen.other', value: '3' }, { action_type: 'onsite_conversion.lead_grouped', value: '5' }]),
    5
  );
});

test('AC16: insight rows carry form leads and the ad set id', async () => {
  const stub = stubFetch((url) =>
    url.includes('fields=ad_id%2Cactions') || url.includes('fields=ad_id,actions')
      ? ok([{ ad_id: '1', date_start: '2026-12-01', actions: NINE_ROW }])
      : ok([{ ad_id: '1', ad_name: 'A', adset_id: 's1', adset_name: 'Set one', campaign_id: 'c1', campaign_name: 'C', spend: '10', date_start: '2026-12-01' }])
  );
  try {
    const rows = await fetchMetaInsights('act_formleads', 30, { since: '2026-12-01', until: '2026-12-01' });
    assert.equal(rows[0].Leads, 6);
    assert.equal(rows[0]['Ad Set ID'], 's1');
    assert.equal(rows[0]['Ad Set Name'], 'Set one');
    assert.ok(stub.calls.some((u) => u.includes('adset_id')));
  } finally {
    stub.restore();
  }
});

// --- AC10: status words ---
test('AC10: one set of status words', () => {
  assert.equal(statusWords('ACTIVE'), 'Active');
  assert.equal(statusWords('PAUSED'), 'Off');
  assert.equal(statusWords('CAMPAIGN_PAUSED'), 'Off (campaign)');
  assert.equal(statusWords('ADSET_PAUSED'), 'Off (ad set)');
  assert.equal(statusWords('WITH_ISSUES'), 'With issues');
  assert.equal(statusWords('PENDING_REVIEW'), 'In review');
  assert.equal(statusWords('ARCHIVED'), 'Archived');
  assert.equal(statusWords(null), 'Unknown');
  assert.equal(statusWords(undefined), 'Unknown');
  assert.equal(statusWords('SOMETHING_NEW'), 'Something new');
});

// --- AC9, AC11: ad set list ---
test('AC9: ad set list reads status, budgets in dollars and the campaign budget', async () => {
  const stub = stubFetch(() =>
    ok([
      { id: 's1', name: 'Set one', effective_status: 'PAUSED', daily_budget: '4500', lifetime_budget: '0', campaign: { id: 'c1', name: 'Camp', daily_budget: undefined } },
      { id: 's2', name: 'Set two', effective_status: 'CAMPAIGN_PAUSED', campaign: { id: 'c2', name: 'Camp CBO', daily_budget: '13000' } },
      { id: 's3', name: 'Set three', effective_status: 'ACTIVE', lifetime_budget: '50000', campaign: { id: 'c1', name: 'Camp' } },
    ])
  );
  try {
    const map = await fetchMetaAdSets('act_adsets', null, { fresh: true });
    assert.match(stub.calls[0], /\/adsets\?/);
    assert.deepEqual(map.get('s1'), {
      id: 's1',
      name: 'Set one',
      campaignId: 'c1',
      effectiveStatus: 'PAUSED',
      statusLabel: 'Off',
      dailyBudget: 45,
      lifetimeBudget: null,
      campaignDailyBudget: null,
      campaignLifetimeBudget: null,
    });
    assert.equal(map.get('s2').dailyBudget, null);
    assert.equal(map.get('s2').campaignDailyBudget, 130);
    assert.equal(map.get('s2').statusLabel, 'Off (campaign)');
    assert.equal(map.get('s3').lifetimeBudget, 500);
  } finally {
    stub.restore();
  }
});

test('AC9: ad set list keeps only the client campaigns when a filter is set', async () => {
  const stub = stubFetch(() =>
    ok([
      { id: 's1', name: 'In', effective_status: 'ACTIVE', campaign: { id: 'c1', name: 'SS | Mastermind direct' } },
      { id: 's2', name: 'Out', effective_status: 'ACTIVE', campaign: { id: 'c2', name: 'old mastermind' } },
    ])
  );
  try {
    const map = await fetchMetaAdSets('act_adsets_filter', 'Mastermind', { fresh: true });
    assert.match(decodeURIComponent(stub.calls[0]), /"value":"Mastermind"/);
    assert.deepEqual([...map.keys()], ['s1']);
  } finally {
    stub.restore();
  }
});

test('AC9/P2: a failed or timed-out ad set read gives null, never a throw', async () => {
  const s1 = stubFetch(() => fail());
  try {
    assert.equal(await quiet(() => fetchMetaAdSets('act_adsets_fail', null, { fresh: true })), null);
  } finally {
    s1.restore();
  }
  const s2 = stubFetch(() => {
    throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
  });
  try {
    assert.equal(await quiet(() => fetchMetaAdSets('act_adsets_timeout', null, { fresh: true })), null);
  } finally {
    s2.restore();
  }
});

test('AC9: the ads call carries each ad set id, and an unspent ad gets its ad set name (AC4)', async () => {
  const stub = stubFetch(() =>
    ok([{ id: '7', name: 'New ad', effective_status: 'ACTIVE', campaign: { id: 'c1', name: 'Camp' }, adset: { id: 's1' } }])
  );
  try {
    const map = await fetchMetaAdStatuses('act_adset_id', null, { fresh: true });
    assert.match(stub.calls[0], /adset%7Bid%7D|adset\{id\}/);
    assert.equal(map.get('7').adSetId, 's1');
    const fresh = getNewAdsFromMeta(map, new Set(), new Map([['s1', { name: 'Set one' }]]));
    assert.equal(fresh[0].adSetName, 'Set one');
    // Without the ad set list, still no crash.
    assert.equal(getNewAdsFromMeta(map, new Set())[0].adSetName, '');
  } finally {
    stub.restore();
  }
});

// --- AC6 to AC8, AC11, AC15: by-ad-set rows in the verdict ---
const today = '2026-12-16';
const T = { costPerMeeting: 400, costPerQualifiedMeeting: 350, cpl: 150 };
const meta = { c1: { name: 'Video ads + winners', startTime: '2026-11-13T00:00:00+1000', effectiveStatus: 'ACTIVE' } };
const row = (adId, adName, setId, setName, spend) => ({
  'Campaign ID': 'c1',
  'Campaign Name': 'Video ads + winners',
  'Ad ID': adId,
  'Ad Name': adName,
  'Ad Set ID': setId,
  'Ad Set Name': setName,
  Spend: spend,
});
const SCRIPT2 = '13/11/26 - Thin margins STOP (Script 2) | Sam video with graphics';
const rows = [
  row('1', SCRIPT2, 's1', '13/11/26 - SS - Book a call - Video ads + winners', 212.24),
  row('2', SCRIPT2, 's2', 'Thin margins STOP (Script 2) | 03/12/26 - $45/day', 251.51),
  row('3', 'More revenue STOP (Script 3)', 's1', '13/11/26 - SS - Book a call - Video ads + winners', 2217.41),
  // An archived ad: spend in the insights, absent from the ads list.
  row('9', 'Old archived ad', 's1', '13/11/26 - SS - Book a call - Video ads + winners', 100.1),
  // No ad set id at all.
  { 'Campaign ID': 'c1', 'Campaign Name': 'Video ads + winners', 'Ad ID': '10', 'Ad Name': 'Mystery', Spend: 5 },
];
const ads = [
  { adId: '1', adName: SCRIPT2, campaignId: 'c1', adSetId: 's1', status: 'CAMPAIGN_PAUSED', statusKnown: true },
  { adId: '2', adName: SCRIPT2, campaignId: 'c1', adSetId: 's2', status: 'ACTIVE', statusKnown: true },
  { adId: '3', adName: 'More revenue STOP (Script 3)', campaignId: 'c1', adSetId: 's1', status: 'ACTIVE', statusKnown: true },
  // Live now, no spend yet, in a third ad set.
  { adId: '4', adName: 'Brand new', campaignId: 'c1', adSetId: 's3', status: 'ACTIVE', statusKnown: true },
];
const adSets = new Map([
  ['s1', { id: 's1', campaignId: 'c1', name: '13/11/26 - SS - Book a call - Video ads + winners', statusLabel: 'Off', effectiveStatus: 'PAUSED', dailyBudget: 130, lifetimeBudget: null, campaignDailyBudget: null }],
  ['s2', { id: 's2', campaignId: 'c1', name: 'Thin margins STOP (Script 2) | 03/12/26 - $45/day', statusLabel: 'Active', effectiveStatus: 'ACTIVE', dailyBudget: 45, lifetimeBudget: null, campaignDailyBudget: null }],
  ['s3', { id: 's3', campaignId: 'c1', name: 'New set', statusLabel: 'Active', effectiveStatus: 'ACTIVE', dailyBudget: null, lifetimeBudget: 300, campaignDailyBudget: null }],
]);
const lead = (o) => ({ campaignName: 'Video ads + winners', qualified: true, meetingBooked: false, qualifiedMeeting: false, pickUpStatus: '', ...o });
const leads = [
  lead({ adName: SCRIPT2, adSetName: 'Thin margins STOP (Script 2) | 03/12/26 - $45/day', meetingBooked: true, qualifiedMeeting: true }),
  lead({ adName: SCRIPT2, adSetName: '13/11/26 - SS - Book a call - Video ads + winners' }),
  lead({ adName: 'More revenue STOP (Script 3)', meetingBooked: true }),
  lead({ adName: 'More revenue STOP (Script 3)' }),
  lead({ adName: 'A renamed ad' }),
];
const report = (o = {}) =>
  buildCampaignReports({ rows, ads, leads, campaignsMeta: meta, targets: T, rangeDays: 30, today, statusOk: true, accountId: 'act_543', adSets, ...o })
    .campaigns[0];
const set = (c, id) => c.adSetRows.find((s) => s.id === id);
const cents = (n) => Math.round(n * 100);

test('AC7: ad set spend adds up to the campaign, archived and unknown spend included', () => {
  const c = report();
  assert.equal(cents(c.adSetRows.reduce((s, r) => s + r.spend, 0)), cents(c.spend));
  assert.equal(cents(set(c, 's1').spend), cents(212.24 + 2217.41 + 100.1));
  const other = c.adSetRows.find((s) => s.other);
  assert.equal(other.name, 'Other spend');
  assert.equal(other.spend, 5);
});

test('AC7: ad set leads and meetings plus unmatched add up to the campaign', () => {
  const c = report();
  assert.equal(c.adSetRows.reduce((s, r) => s + r.leads, 0) + c.unmatchedAdLeads, c.leads);
  assert.equal(c.adSetRows.reduce((s, r) => s + r.meetings, 0), c.meetings);
  assert.equal(set(c, 's2').leads, 1);
  assert.equal(set(c, 's2').meetings, 1);
  assert.equal(set(c, 's2').qualifiedMeetings, 1);
  assert.equal(set(c, 's1').leads, 3);
  assert.equal(set(c, 's1').meetings, 1);
});

test('AC6: twin ads stay split by ad set (twin rule unchanged)', () => {
  const c = report();
  const a1 = c.ads.find((a) => a.adId === '1');
  const a2 = c.ads.find((a) => a.adId === '2');
  assert.equal(a1.leads, 1);
  assert.equal(a2.leads, 1);
  assert.equal(a2.meetings, 1);
  assert.equal(a1.adSetName, '13/11/26 - SS - Book a call - Video ads + winners');
  assert.equal(a2.adSetName, 'Thin margins STOP (Script 2) | 03/12/26 - $45/day');
});

test('AC6, AC11, AC12: each ad set row carries status, budget, costs, link and its ads', () => {
  const c = report();
  const s2 = set(c, 's2');
  assert.equal(s2.status, 'Active');
  assert.deepEqual(s2.budget, { kind: 'daily', amount: 45 });
  assert.equal(cents(s2.costPerLead), cents(251.51));
  assert.equal(cents(s2.costPerMeeting), cents(251.51));
  assert.equal(cents(s2.costPerQualifiedMeeting), cents(251.51));
  assert.match(s2.link, /act=543/);
  assert.match(s2.link, /selected_adset_ids=s2/);
  assert.deepEqual(s2.ads.map((a) => a.adId), ['2']);
  assert.deepEqual(set(c, 's3').budget, { kind: 'lifetime', amount: 300 });
  assert.equal(set(c, 's1').costPerQualifiedMeeting, null);
});

test('AC8: ad sets that spent or are live, biggest spender first; nested ads the same', () => {
  const c = report();
  assert.deepEqual(c.adSetRows.map((s) => s.id), ['s1', 's2', '__other', 's3']);
  assert.deepEqual(set(c, 's1').ads.map((a) => a.adId), ['3', '1']);
  assert.deepEqual(set(c, 's3').ads.map((a) => a.adId), ['4']);
});

test('AC11: a campaign that holds the budget says so', () => {
  const cbo = new Map([...adSets].map(([k, v]) => [k, { ...v, dailyBudget: null, lifetimeBudget: null, campaignDailyBudget: 130 }]));
  const c = report({ adSets: cbo });
  assert.deepEqual(set(c, 's1').budget, { kind: 'campaign' });
  assert.deepEqual(c.campaignBudget, { kind: 'daily', amount: 130 });
});

test('AC15a: ad set list failed: names from insights, status Unknown, no budget', () => {
  const c = report({ adSets: null });
  assert.equal(c.adSetDetails, false);
  assert.equal(set(c, 's2').name, 'Thin margins STOP (Script 2) | 03/12/26 - $45/day');
  assert.equal(set(c, 's2').status, 'Unknown');
  assert.equal(set(c, 's2').budget, null);
  assert.equal(set(c, 's2').leads, 1);
  // The unspent ad's ad set has no name from insights: it still shows, by id.
  assert.ok(set(c, 's3'));
});

test('AC15b: ad statuses failed: spend by ad set, leads not split, never zeros', () => {
  const c = report({ ads: [], statusOk: false });
  assert.equal(c.leadsSplit, false);
  assert.equal(cents(c.adSetRows.reduce((s, r) => s + r.spend, 0)), cents(c.spend));
  assert.equal(set(c, 's1').leads, null);
  assert.equal(set(c, 's1').meetings, null);
});

test('AC15c: a campaign with nothing spent or live has no ad set rows', () => {
  const r = buildCampaignReports({
    rows: [row('1', SCRIPT2, 's1', 'x', 0)],
    ads: [],
    leads: [],
    campaignsMeta: meta,
    targets: T,
    rangeDays: 30,
    today,
    statusOk: true,
    accountId: 'act_543',
    adSets,
  });
  assert.equal(r.campaigns.length, 0);
});

test('AC14: without the new inputs, campaign figures and warnings are what they were', () => {
  const plainRows = rows.map(({ ['Ad Set ID']: _id, ...r }) => r);
  const plainAds = ads.map(({ adSetId: _s, ...a }) => a);
  const before = buildCampaignReports({ rows: plainRows, ads: plainAds, leads, campaignsMeta: meta, targets: T, rangeDays: 30, today, statusOk: true, accountId: 'act_543' }).campaigns[0];
  const after = report();
  for (const k of ['spend', 'leads', 'meetings', 'qualifiedMeetings', 'stop', 'unmatchedAdLeads']) assert.equal(after[k], before[k], k);
  assert.equal(after.verdict.code, before.verdict.code);
  assert.equal(after.adWarning.state, before.adWarning.state);
  assert.deepEqual(after.ads.map((a) => [a.adId, a.leads, a.meetings]), before.ads.map((a) => [a.adId, a.leads, a.meetings]));
});

// Karl, 16 Dec: each ad inside an ad set shows its own costs too.
test('nested ads carry cost per lead, per booked meeting and per qualified meeting', () => {
  const c = report();
  const a3 = set(c, 's1').ads.find((a) => a.adId === '3');
  assert.equal(cents(a3.costPerLead), cents(2217.41 / 2));
  assert.equal(cents(a3.costPerMeeting), cents(2217.41));
  assert.equal(a3.costPerQualifiedMeeting, null); // its meeting was not qualified
  const a4 = set(c, 's3').ads.find((a) => a.adId === '4');
  assert.equal(a4.costPerLead, null); // no spend, no leads: no cost, never $0 or Infinity
  assert.equal(a4.costPerMeeting, null);
});
