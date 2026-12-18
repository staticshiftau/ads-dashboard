// src/lib/report.js: the joins of Meta's numbers to the Leads Tracker rows, moved out of
// the web code so a plain Node job can import them.
//
// The move must not change one answer. tests/fixtures/old-join.mjs holds the code as it
// was inline in the route and the two pages; every case below runs old and new on the
// same inputs and expects the same result, key for key.
//
// Every client, campaign, ad and lead here is made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  emptyClientReport,
  clientReportBeforeMeta,
  buildClientReport,
  overviewReplacementCount,
  clientPageReplacement,
  reportRangeDays,
  sydneyToday,
  clientAdsBeforeMeta,
  buildClientAds,
  buildClientCheck,
} from '../src/lib/report.js';
import { processLeads, filterLeadsByDays, filterLeadsByDateRange } from '../src/lib/leads.js';
import { applyMetaStatuses, getNewAdsFromMeta } from '../src/lib/meta.js';
import {
  oldRouteClientResult,
  oldReplacementCount,
  oldClientPageBlock,
  oldRangeDaysAndToday,
  oldFetchClientAds,
  oldDashboardForClient,
} from './fixtures/old-join.mjs';

const leadFns = { processLeads, filterLeadsByDays, filterLeadsByDateRange };
const metaFns = { applyMetaStatuses, getNewAdsFromMeta };

// ---------- Made-up account ----------

const ACME = { slug: 'acme-co', name: 'Acme Co', fbAdAccountId: 'act_1001' };
const NO_ACCOUNT = { slug: 'no-account', name: 'No Account Pty', fbAdAccountId: null };

const TODAY = '2026-12-10';
const SINCE = '2026-11-11';
const UNTIL = '2026-12-10';

const TARGETS = {
  costPerMeeting: 400,
  costPerQualifiedMeeting: 500,
  cpl: 150,
  callQualifiedRate: 70,
  leadQualifiedRate: 60,
};

const CAMPAIGN = {
  main: { id: 'c1', name: 'Demo | Book a call | Main' },
  fresh: { id: 'c2', name: 'Demo | New launch' },
  zero: { id: 'c3', name: 'Demo | Zero spend' },
  renamed: { id: 'c4', name: 'Demo | Renamed ad' },
  paused: { id: 'c5', name: 'Demo | Paused campaign' },
  twins: { id: 'c6', name: 'Demo | Twins' },
};

// One daily insight row, shaped as fetchMetaInsights returns it.
function row(date, campaign, adId, adName, setId, setName, spend) {
  return {
    Date: date,
    'Ad Name': adName,
    'Ad ID': adId,
    'Campaign Name': campaign.name,
    'Campaign ID': campaign.id,
    'Ad Set ID': setId,
    'Ad Set Name': setName,
    Status: 'ACTIVE',
    Spend: spend,
    Leads: 0,
    Impressions: 1000,
    Clicks: 10,
    'Link Clicks': 8,
  };
}

function insightRows() {
  return [
    // Main: an active ad over target with no booked meeting, an ad with a meeting, a paused ad.
    row('2026-11-20', CAMPAIGN.main, 'a1', 'Hook one | image', 's1', 'Set one', 350),
    row('2026-12-01', CAMPAIGN.main, 'a1', 'Hook one | image', 's1', 'Set one', 250),
    row('2026-11-21', CAMPAIGN.main, 'a2', 'Hook two | video', 's1', 'Set one', 300),
    row('2026-11-22', CAMPAIGN.main, 'a3', 'Hook three | image', 's2', 'Set two', 700),
    // Under 5 days old on TODAY.
    row('2026-12-09', CAMPAIGN.fresh, 'b1', 'Launch hook | image', 's5', 'Set five', 150),
    // Zero spend: the campaign has rows but never spent.
    row('2026-11-25', CAMPAIGN.zero, 'z1', 'Quiet hook | image', 's6', 'Set six', 0),
    // The ad was renamed in Meta after its lead was written.
    row('2026-11-26', CAMPAIGN.renamed, 'r1', 'Old hook | video | extra words', 's4', 'Set four', 900),
    row('2026-11-27', CAMPAIGN.renamed, 'r2', 'Other hook | image', 's7', 'Set seven', 100),
    // A campaign already switched off in Meta.
    row('2026-11-15', CAMPAIGN.paused, 'p1', 'Paused hook | image', 's8', 'Set eight', 1200),
    // Two ads with the same name in different ad sets.
    row('2026-11-28', CAMPAIGN.twins, 't1', 'Twin hook | image', 's9', 'Twin set A', 260),
    row('2026-11-28', CAMPAIGN.twins, 't2', 'Twin hook | image', 's10', 'Twin set B', 240),
    // A row with no ad set id goes to "Other spend".
    row('2026-11-29', CAMPAIGN.twins, 't3', 'Loose hook | image', '', '', 40),
  ];
}

function statusInfo(name, effectiveStatus, campaign, adSetId) {
  return { name, effectiveStatus, campaignName: campaign.name, campaignId: campaign.id, adSetId, thumbnailUrl: null, imageUrl: null, isVideo: false };
}

function statuses() {
  return new Map([
    ['a1', statusInfo('Hook one | image', 'ACTIVE', CAMPAIGN.main, 's1')],
    ['a2', statusInfo('Hook two | video', 'ACTIVE', CAMPAIGN.main, 's1')],
    ['a3', statusInfo('Hook three | image', 'PAUSED', CAMPAIGN.main, 's2')],
    // Live, never spent, no insight rows.
    ['a4', statusInfo('Hook four | image', 'ACTIVE', CAMPAIGN.main, 's2')],
    ['b1', statusInfo('Launch hook | image', 'ACTIVE', CAMPAIGN.fresh, 's5')],
    ['z1', statusInfo('Quiet hook | image', 'ACTIVE', CAMPAIGN.zero, 's6')],
    ['r1', statusInfo('Old hook | video | extra words', 'ACTIVE', CAMPAIGN.renamed, 's4')],
    ['r2', statusInfo('Other hook | image', 'ACTIVE', CAMPAIGN.renamed, 's7')],
    ['p1', statusInfo('Paused hook | image', 'CAMPAIGN_PAUSED', CAMPAIGN.paused, 's8')],
    ['t1', statusInfo('Twin hook | image', 'ACTIVE', CAMPAIGN.twins, 's9')],
    ['t2', statusInfo('Twin hook | image', 'ACTIVE', CAMPAIGN.twins, 's10')],
    ['t3', statusInfo('Loose hook | image', 'WITH_ISSUES', CAMPAIGN.twins, null)],
  ]);
}

function campaignsMeta() {
  return {
    c1: { name: CAMPAIGN.main.name, startTime: '2026-09-01T09:00:00+1000', effectiveStatus: 'ACTIVE' },
    c2: { name: CAMPAIGN.fresh.name, startTime: '2026-12-08T09:00:00+1100', effectiveStatus: 'ACTIVE' },
    c3: { name: CAMPAIGN.zero.name, startTime: '2026-10-01T09:00:00+1000', effectiveStatus: 'ACTIVE' },
    c4: { name: CAMPAIGN.renamed.name, startTime: '2026-09-15T09:00:00+1000', effectiveStatus: 'ACTIVE' },
    c5: { name: CAMPAIGN.paused.name, startTime: '2026-08-01T09:00:00+1000', effectiveStatus: 'PAUSED' },
    c6: { name: CAMPAIGN.twins.name, startTime: null, effectiveStatus: null },
  };
}

function adSetInfo(id, name, campaign, effectiveStatus, statusLabel, budgets = {}) {
  return {
    id,
    name,
    campaignId: campaign.id,
    effectiveStatus,
    statusLabel,
    dailyBudget: null,
    lifetimeBudget: null,
    campaignDailyBudget: null,
    campaignLifetimeBudget: null,
    ...budgets,
  };
}

function adSetMap() {
  return new Map([
    ['s1', adSetInfo('s1', 'Set one', CAMPAIGN.main, 'ACTIVE', 'Active', { dailyBudget: 50 })],
    ['s2', adSetInfo('s2', 'Set two', CAMPAIGN.main, 'PAUSED', 'Off', { lifetimeBudget: 900 })],
    ['s5', adSetInfo('s5', 'Set five', CAMPAIGN.fresh, 'ACTIVE', 'Active', { campaignDailyBudget: 80 })],
    ['s6', adSetInfo('s6', 'Set six', CAMPAIGN.zero, 'ACTIVE', 'Active')],
    ['s4', adSetInfo('s4', 'Set four', CAMPAIGN.renamed, 'ACTIVE', 'Active', { campaignLifetimeBudget: 3000 })],
    ['s7', adSetInfo('s7', 'Set seven', CAMPAIGN.renamed, 'ACTIVE', 'Active')],
    ['s8', adSetInfo('s8', 'Set eight', CAMPAIGN.paused, 'CAMPAIGN_PAUSED', 'Off (campaign)')],
    ['s9', adSetInfo('s9', 'Twin set A', CAMPAIGN.twins, 'ACTIVE', 'Active')],
    // s10 is missing on purpose: its name then comes from the insight rows.
  ]);
}

// One raw tracker row, as fetchAllLeadsWithStatus returns it (before processLeads).
let leadNo = 0;
function rawLead({ created, campaign, adset = '', ad, pickUp = '', discovery = '', slug = ACME.slug, booked = '', scheduled = '' }) {
  leadNo++;
  return {
    created_time: created,
    ad_name: ad,
    adset_name: adset,
    campaign_name: campaign,
    form_name: 'Demo form',
    platform: 'fb',
    full_name: `Test Person ${leadNo}`,
    phone: `6140000${String(leadNo).padStart(4, '0')}`,
    email: `test${leadNo}@example.com`,
    pick_up: pickUp,
    discovery,
    call_booked_date: booked,
    call_scheduled_for: scheduled,
    sales_call: '',
    close: '',
    _clientSlug: slug,
  };
}

function trackerLeads() {
  leadNo = 0;
  return [
    // Main campaign.
    rawLead({ created: '2026-11-21T01:00:00+0000', campaign: CAMPAIGN.main.name, adset: 'Set one', ad: 'Hook one | image', pickUp: 'Qualified' }),
    rawLead({ created: '25/11/2026 10:15', campaign: CAMPAIGN.main.name, adset: 'Set one', ad: 'Hook one | image', pickUp: 'No pickup yet' }),
    rawLead({ created: '2026-11-22T03:00:00+0000', campaign: CAMPAIGN.main.name, adset: 'Set one', ad: 'Hook two | video', pickUp: 'Qualified', discovery: 'Booked', booked: '23/11/2026', scheduled: '30/11/2026' }),
    rawLead({ created: '2026-11-23T03:00:00+0000', campaign: CAMPAIGN.main.name, adset: 'Set two', ad: 'Hook three | image', pickUp: 'unqualified' }),
    // A lead whose ad name matches no ad in its campaign.
    rawLead({ created: '2026-11-24T03:00:00+0000', campaign: CAMPAIGN.main.name, adset: 'Set one', ad: 'Never existed | image', pickUp: 'FALSE' }),
    // New launch.
    rawLead({ created: '2026-12-09T03:00:00+0000', campaign: CAMPAIGN.fresh.name, adset: 'Set five', ad: 'Launch hook | image' }),
    // Zero-spend campaign.
    rawLead({ created: '2026-11-26T03:00:00+0000', campaign: CAMPAIGN.zero.name, adset: 'Set six', ad: 'Quiet hook | image', pickUp: 'Qualified' }),
    // Written before the ad was renamed in Meta, and it booked a meeting.
    rawLead({ created: '2026-11-27T03:00:00+0000', campaign: CAMPAIGN.renamed.name, adset: 'Set four', ad: 'Old hook | video', pickUp: 'Qualified', discovery: 'Booked', booked: '27/11/2026', scheduled: '04/12/2026' }),
    rawLead({ created: '2026-11-28T03:00:00+0000', campaign: CAMPAIGN.renamed.name, adset: 'Set seven', ad: 'Other hook | image', pickUp: 'Qualified' }),
    // Twins: one lead names its ad set, one does not, one is a counted no-show.
    rawLead({ created: '2026-11-29T03:00:00+0000', campaign: CAMPAIGN.twins.name, adset: 'Twin set B', ad: 'Twin hook | image', pickUp: 'Qualified' }),
    rawLead({ created: '2026-11-30T03:00:00+0000', campaign: CAMPAIGN.twins.name, adset: '', ad: 'Twin hook | image', pickUp: 'Qualified' }),
    rawLead({ created: '2026-12-01T03:00:00+0000', campaign: CAMPAIGN.twins.name, adset: 'Twin set A', ad: 'Twin hook | image', pickUp: 'Qualified', discovery: 'No Show', booked: '01/12/2026', scheduled: '09/12/2026' }),
    // No ad match at all: the tracker campaign is not in Meta.
    rawLead({ created: '2026-12-02T03:00:00+0000', campaign: 'Demo | Deleted campaign', adset: 'Gone set', ad: 'Gone hook | image', pickUp: 'Qualified' }),
    // Out of the date range.
    rawLead({ created: '2026-10-01T03:00:00+0000', campaign: CAMPAIGN.main.name, adset: 'Set one', ad: 'Hook one | image', pickUp: 'Qualified', discovery: 'Booked' }),
    // Another client's lead with the same names: never counted for Acme.
    rawLead({ created: '2026-11-25T03:00:00+0000', campaign: CAMPAIGN.main.name, adset: 'Set one', ad: 'Hook one | image', pickUp: 'Qualified', discovery: 'Booked', slug: 'other-co' }),
  ];
}

const fulfilled = (value) => ({ status: 'fulfilled', value });
const rejected = (reason) => ({ status: 'rejected', reason });

// Fresh inputs every call, so neither side can be handed data the other one touched.
function routeInputs(overrides = {}) {
  return {
    client: ACME,
    settingsResult: fulfilled({ [ACME.slug]: { ...TARGETS }, 'other-co': { cpl: 10 } }),
    leadsResult: fulfilled({
      leads: trackerLeads(),
      tabStatus: { [ACME.slug]: 'ok', 'other-co': 'ok' },
      tabUnreadable: { [ACME.slug]: 0 },
    }),
    rows: insightRows(),
    statusMap: statuses(),
    campaignsMeta: campaignsMeta(),
    adSets: adSetMap(),
    since: SINCE,
    until: UNTIL,
    days: 30,
    rangeDays: 30,
    today: TODAY,
    ...overrides,
  };
}

/** Run the old inline code and the new library on separately built, identical inputs. */
function bothRoute(makeOverrides = () => ({})) {
  const oldResult = oldRouteClientResult(routeInputs(makeOverrides()));
  const newResult = buildClientReport({ ...routeInputs(makeOverrides()), leadFns });
  return { oldResult, newResult };
}

function assertSame(oldResult, newResult) {
  assert.deepStrictEqual(newResult, oldResult);
  // The route answers in JSON, so key order and dropped undefined values count too.
  assert.equal(JSON.stringify(newResult), JSON.stringify(oldResult));
}

const byId = (report, id) => report.campaigns.find((c) => c.id === id);

// ---------- /api/verdicts join: old against new ----------

test('verdicts: the full account gives the same report as the old inline code', () => {
  const { oldResult, newResult } = bothRoute();
  assertSame(oldResult, newResult);

  // The fixture really holds the cases it claims to.
  assert.equal(newResult.state, 'ok');
  assert.deepEqual(newResult.client, { name: 'Acme Co', slug: 'acme-co' });
  assert.deepEqual(newResult.targets, TARGETS);
  assert.equal(newResult.rangeDays, 30);
  // An active ad over target with no booked meeting is flagged; the paused one is not.
  const main = byId(newResult, 'c1');
  assert.equal(main.adWarning.state, 'flagged');
  assert.deepEqual(main.adWarning.ads.map((a) => a.adId), ['a1']);
  assert.equal(main.ads.find((a) => a.adId === 'a3').status, 'PAUSED');
  assert.equal(main.unmatchedAdLeads, 1);
  // A campaign under 5 days old is left alone.
  assert.equal(byId(newResult, 'c2').verdict.code, 'dont_touch');
  // Zero spend: no report for the campaign, and its lead is not "unmatched".
  assert.equal(byId(newResult, 'c3'), undefined);
  // The renamed ad's meeting cannot be placed, so no ad is flagged there.
  assert.equal(byId(newResult, 'c4').adWarning.state, 'unmatched');
  assert.equal(byId(newResult, 'c4').unmatchedAdLeads, 1);
  // Already off in Meta.
  assert.equal(byId(newResult, 'c5').adWarning.state, 'campaign_paused');
  assert.equal(byId(newResult, 'c5').stop, false);
  // Only the lead whose campaign is not in Meta is unmatched.
  assert.equal(newResult.unmatchedLeads, 1);
  assert.ok(newResult.warningCount > 0);
});

const ROUTE_CASES = [
  ['a client with no targets row', () => ({ settingsResult: fulfilled({ 'other-co': { cpl: 10 } }) }), 'ok'],
  ['targets all blank', () => ({ settingsResult: fulfilled({ [ACME.slug]: { costPerMeeting: null, costPerQualifiedMeeting: null, cpl: null, callQualifiedRate: null, leadQualifiedRate: null } }) }), 'ok'],
  ['only a cost-per-lead target', () => ({ settingsResult: fulfilled({ [ACME.slug]: { cpl: 150 } }) }), 'ok'],
  ['ad statuses could not be read', () => ({ statusMap: null }), 'ok'],
  ['ad sets could not be read', () => ({ adSets: null }), 'ok'],
  ['no ad sets and no statuses', () => ({ adSets: null, statusMap: null }), 'ok'],
  ['Meta returned no rows at all', () => ({ rows: [] }), 'ok'],
  ['no leads in the tracker', () => ({ leadsResult: fulfilled({ leads: [], tabStatus: { [ACME.slug]: 'ok' }, tabUnreadable: {} }) }), 'ok'],
  ['a range under 5 days', () => ({ since: '2026-12-08', until: '2026-12-10', rangeDays: 3 }), 'ok'],
  ['a range that holds no leads and no spend dates', () => ({ since: '2026-01-01', until: '2026-01-31', rangeDays: 31 }), 'ok'],
  ['insights unavailable', () => ({ rows: null }), 'meta_unavailable'],
  ['campaign list unavailable', () => ({ campaignsMeta: null }), 'meta_unavailable'],
  ['targets failed to load', () => ({ settingsResult: rejected(new Error('Settings read failed: made-up error')) }), 'targets_unavailable'],
  ['targets failed with no reason given', () => ({ settingsResult: rejected(undefined) }), 'targets_unavailable'],
  ['the tracker read failed', () => ({ leadsResult: rejected(new Error('made-up error')) }), 'leads_unavailable'],
  ['this client tab failed to load', () => ({ leadsResult: fulfilled({ leads: trackerLeads(), tabStatus: { [ACME.slug]: 'error', 'other-co': 'ok' }, tabUnreadable: {} }) }), 'leads_unavailable'],
  ['a client with no ad account', () => ({ client: NO_ACCOUNT }), 'no_account'],
  ['no ad account wins over failed targets', () => ({ client: NO_ACCOUNT, settingsResult: rejected(new Error('made-up error')), leadsResult: rejected(new Error('made-up error')) }), 'no_account'],
  ['failed targets win over a failed tracker', () => ({ settingsResult: rejected(new Error('made-up error')), leadsResult: rejected(new Error('made-up error')) }), 'targets_unavailable'],
  ['a failed tracker wins over failed Meta', () => ({ leadsResult: rejected(new Error('made-up error')), rows: null }), 'leads_unavailable'],
];

for (const [name, makeOverrides, state] of ROUTE_CASES) {
  test(`verdicts: ${name} - same as the old inline code`, () => {
    const { oldResult, newResult } = bothRoute(makeOverrides);
    assertSame(oldResult, newResult);
    assert.equal(newResult.state, state);
  });
}

test('verdicts: a client with no targets is told to set them, and nothing is flagged', () => {
  const { newResult } = bothRoute(() => ({ settingsResult: fulfilled({}) }));
  assert.deepEqual(newResult.targets, {});
  assert.ok(newResult.campaigns.length > 0);
  for (const c of newResult.campaigns.filter((x) => x.verdict.code !== 'dont_touch')) {
    assert.equal(c.verdict.code, 'set_targets');
  }
  assert.equal(newResult.warningCount, 0);
});

test('verdicts: failed targets carry the reason, and a missing reason is left out of the JSON', () => {
  const withReason = buildClientReport({ ...routeInputs({ settingsResult: rejected(new Error('made-up error')) }), leadFns });
  assert.equal(withReason.message, 'made-up error');
  const noReason = buildClientReport({ ...routeInputs({ settingsResult: rejected(undefined) }), leadFns });
  assert.equal('message' in JSON.parse(JSON.stringify(noReason)), false);
});

test('verdicts: with no since and until the last N days are used, same as the old inline code', () => {
  // filterLeadsByDays reads the clock, so these leads are dated from today.
  const iso = (daysAgo) => new Date(Date.now() - daysAgo * 86400000).toISOString().slice(0, 10);
  const recent = () => [
    rawLead({ created: `${iso(2)} 09:00 AEST`, campaign: CAMPAIGN.main.name, adset: 'Set one', ad: 'Hook one | image', pickUp: 'Qualified' }),
    rawLead({ created: `${iso(3)} 09:00 AEST`, campaign: CAMPAIGN.main.name, adset: 'Set one', ad: 'Hook two | video', pickUp: 'Qualified', discovery: 'Booked' }),
    rawLead({ created: `${iso(45)} 09:00 AEST`, campaign: CAMPAIGN.main.name, adset: 'Set one', ad: 'Hook one | image', pickUp: 'Qualified', discovery: 'Booked' }),
  ];
  const overrides = () => ({
    since: null,
    until: null,
    days: 30,
    leadsResult: fulfilled({ leads: recent(), tabStatus: { [ACME.slug]: 'ok' }, tabUnreadable: {} }),
  });
  const { oldResult, newResult } = bothRoute(overrides);
  assertSame(oldResult, newResult);
  const main = byId(newResult, 'c1');
  assert.equal(main.leads, 2); // the 45-day-old lead is out of range
  assert.equal(main.meetings, 1);
});

test('verdicts: only one of since and until falls back to days, same as the old inline code', () => {
  const { oldResult, newResult } = bothRoute(() => ({ since: SINCE, until: null, days: 0 }));
  assertSame(oldResult, newResult);
});

test('verdicts: the states known before Meta match the full answer, and Meta is wanted otherwise', () => {
  for (const [, makeOverrides, state] of ROUTE_CASES) {
    const before = clientReportBeforeMeta(routeInputs(makeOverrides()));
    const full = oldRouteClientResult(routeInputs(makeOverrides()));
    if (['no_account', 'targets_unavailable', 'leads_unavailable'].includes(state)) {
      assertSame(full, before);
    } else {
      assert.equal(before, null);
    }
  }
});

test('verdicts: the empty result is the old base object', () => {
  assert.deepStrictEqual(emptyClientReport(ACME), {
    client: { name: 'Acme Co', slug: 'acme-co' },
    campaigns: [],
    warningCount: 0,
    unmatchedLeads: 0,
  });
});

// ---------- Need Replacement on the two pages: old against new ----------

const day = (date, spend) => ({ date, spend, leads: 0, impressions: 100, clicks: 2, linkClicks: 1 });

// An ad as /api/campaigns returns it.
function pageAd({ adId, adName, campaignName = CAMPAIGN.main.name, adSetName, status, dailyData = [] }) {
  const totalSpend = dailyData.reduce((s, d) => s + d.spend, 0);
  return {
    adId,
    adName,
    campaignName,
    adSetName,
    status,
    totalSpend,
    totalLeads: 0,
    totalImpressions: 100 * dailyData.length,
    totalClicks: 2 * dailyData.length,
    totalLinkClicks: dailyData.length,
    days: dailyData.length,
    dates: dailyData.map((d) => d.date),
    dailyData,
    cpl: 0,
    costPerLinkClick: 0,
    cpm: 0,
  };
}

function historyAds() {
  return [
    // Active, had a lead on 20 Nov, $350 spent since: over 2 x $150.
    pageAd({ adId: 'a1', adName: 'Hook one | image', adSetName: 'Set one', status: 'ACTIVE', dailyData: [day('2026-11-19', 50), day('2026-11-20', 60), day('2026-11-21', 200), day('2026-12-01', 150)] }),
    // Active, $120 and no lead: over the $100 default, under 2 x $150.
    pageAd({ adId: 'a2', adName: 'Hook two | video', adSetName: 'Set one', status: 'ACTIVE', dailyData: [day('2026-11-21', 120)] }),
    // Paused: never needs replacing, whatever it spent.
    pageAd({ adId: 'a3', adName: 'Hook three | image', adSetName: 'Set two', status: 'PAUSED', dailyData: [day('2026-11-22', 900)] }),
    // Renamed in Meta by adding words, the only ad in its ad set: its lead still counts.
    pageAd({ adId: 'r1', adName: 'Old hook | video | extra words', adSetName: 'Set four', status: 'ACTIVE', dailyData: [day('2026-11-26', 780), day('2026-12-06', 20)] }),
    // Active with zero spend.
    pageAd({ adId: 'a4', adName: 'Hook four | image', adSetName: 'Set two', status: 'ACTIVE', dailyData: [] }),
    // Active, $500 and no lead.
    pageAd({ adId: 'a6', adName: 'Hook six | image', adSetName: 'Set six', status: 'ACTIVE', dailyData: [day('2026-11-23', 500)] }),
    // A campaign that began two days ago.
    pageAd({ adId: 'b1', adName: 'Launch hook | image', campaignName: CAMPAIGN.fresh.name, adSetName: 'Set five', status: 'ACTIVE', dailyData: [day('2026-12-08', 40), day('2026-12-09', 45)] }),
  ];
}

// A lead as /api/leads sends it to the browser.
function pageLead({ slug = ACME.slug, campaignName = CAMPAIGN.main.name, adSetName, adName, createdDate, meetingBooked = false }) {
  return {
    createdTime: `${createdDate}T03:00:00+0000`,
    createdDate,
    adName,
    adSetName,
    campaignName,
    formName: 'Demo form',
    platform: 'fb',
    fullName: 'Test Person',
    email: 'test@example.com',
    pickUpStatus: 'Qualified',
    pickedUp: true,
    qualified: true,
    meetingBooked,
    qualifiedMeeting: meetingBooked,
    strategyCall: false,
    closed: false,
    clientSlug: slug,
  };
}

function historyLeads() {
  return [
    pageLead({ adSetName: 'Set one', adName: 'Hook one | image', createdDate: '2026-11-20' }),
    // Written under the ad's old name.
    pageLead({ adSetName: 'Set four', adName: 'Old hook | video', createdDate: '2026-12-05', meetingBooked: true }),
    // No ad match.
    pageLead({ campaignName: 'Demo | Deleted campaign', adSetName: 'Gone set', adName: 'Gone hook | image', createdDate: '2026-12-02' }),
    // Another client's lead on a same-named ad: would clear "Hook six" if it were counted.
    pageLead({ slug: 'other-co', adSetName: 'Set six', adName: 'Hook six | image', createdDate: '2026-12-09' }),
  ];
}

function overviewInputs(overrides = {}) {
  return {
    slug: ACME.slug,
    data: [
      { client: { name: 'Acme Co', slug: ACME.slug }, metaStatus: 'ok', summary: { activeAds: 5 }, ads: [] },
      { client: { name: 'Other Co', slug: 'other-co' }, metaStatus: 'ok', summary: { activeAds: 0 }, ads: [] },
    ],
    history: {
      clients: [{ client: { name: 'Acme Co', slug: ACME.slug }, metaStatus: 'ok', summary: { activeAds: 5 }, ads: historyAds() }],
      leads: { leads: historyLeads(), tabStatus: { [ACME.slug]: 'ok', 'other-co': 'ok' } },
    },
    verdicts: { [ACME.slug]: { state: 'ok', targets: { ...TARGETS } } },
    ...overrides,
  };
}

const OVERVIEW_CASES = [
  ['targets set', () => ({}), 2],
  // The default floor is 2 x $100 since 18 Dec 2026, so a2 ($120 and no lead) is no longer counted.
  ['no targets for the client', () => ({ verdicts: { [ACME.slug]: { state: 'ok', targets: {} } } }), 2],
  ['a verdict that is not ok', () => ({ verdicts: { [ACME.slug]: { state: 'leads_unavailable' } } }), 2],
  ['a verdict that is not ok but carries targets', () => ({ verdicts: { [ACME.slug]: { state: 'meta_unavailable', targets: { cpl: 150 } } } }), 2],
  ['verdicts not loaded', () => ({ verdicts: null }), null],
  ['no verdict for this client', () => ({ verdicts: { 'other-co': { state: 'ok', targets: {} } } }), null],
  ['history not loaded', () => ({ history: null }), null],
  ['history holds no such client', () => ({ history: { clients: [], leads: { leads: [], tabStatus: { [ACME.slug]: 'ok' } } } }), null],
  ['the 12-month Meta read failed', () => ({ history: { clients: [{ client: { slug: ACME.slug }, metaStatus: 'error', ads: [] }], leads: { leads: [], tabStatus: { [ACME.slug]: 'ok' } } } }), null],
  ['the 12-month leads read failed', () => ({ history: { clients: [{ client: { slug: ACME.slug }, metaStatus: 'ok', ads: historyAds() }], leads: null } }), null],
  ['the tracker tab failed in the 12-month read', () => ({ history: { clients: [{ client: { slug: ACME.slug }, metaStatus: 'ok', ads: historyAds() }], leads: { leads: historyLeads(), tabStatus: { [ACME.slug]: 'error' } } } }), null],
  ['nothing is running now', () => ({ data: [{ client: { slug: ACME.slug }, metaStatus: 'ok', summary: { activeAds: 0 } }] }), 0],
  ['nothing running, and nothing else loaded', () => ({ data: [{ client: { slug: ACME.slug }, metaStatus: 'ok', summary: {} }], history: null, verdicts: null }), 0],
  ['the page data is not loaded yet', () => ({ data: null }), 2],
  ['the page data is an error object, not a list', () => ({ data: { error: 'made-up error' } }), 2],
  ['the current Meta read failed', () => ({ data: [{ client: { slug: ACME.slug }, metaStatus: 'error', summary: { activeAds: 0 } }] }), 2],
  ['the client has no ads list in the history', () => ({ history: { clients: [{ client: { slug: ACME.slug }, metaStatus: 'ok' }], leads: { tabStatus: { [ACME.slug]: 'ok' } } } }), 0],
  ['a client with no history entry', () => ({ slug: 'other-co' }), 0],
  ['a client nobody has heard of', () => ({ slug: 'nobody' }), null],
];

for (const [name, makeOverrides, expected] of OVERVIEW_CASES) {
  test(`overview need-replacement count: ${name} - same as the old inline code`, () => {
    const oldResult = oldReplacementCount(overviewInputs(makeOverrides()));
    const newResult = overviewReplacementCount(overviewInputs(makeOverrides()));
    assert.strictEqual(newResult, oldResult);
    assert.strictEqual(newResult, expected);
  });
}

function clientPageInputs(overrides = {}) {
  return {
    history: { status: 'ok', ads: historyAds(), leads: historyLeads().filter((l) => l.clientSlug === ACME.slug) },
    verdicts: { state: 'ok', targets: { ...TARGETS } },
    ...overrides,
  };
}

const CLIENT_PAGE_CASES = [
  ['targets set', () => ({}), 'ok', 300, ['a6', 'a1']],
  ['no targets for the client', () => ({ verdicts: { state: 'ok', targets: {} } }), 'ok', 200, ['a6', 'a1']],
  ['a verdict that is not ok', () => ({ verdicts: { state: 'meta_unavailable' } }), 'ok', 200, ['a6', 'a1']],
  ['a verdict that is not ok but carries targets', () => ({ verdicts: { state: 'meta_unavailable', targets: { cpl: 150 } } }), 'ok', 300, ['a6', 'a1']],
  ['verdicts still loading', () => ({ verdicts: null }), 'loading', 200, []],
  ['history still loading', () => ({ history: { status: 'loading' } }), 'loading', 300, []],
  ['history failed', () => ({ history: { status: 'error' } }), 'error', 300, []],
  ['history failed and verdicts still loading', () => ({ history: { status: 'error' }, verdicts: null }), 'error', 200, []],
  ['nothing running, so an empty history', () => ({ history: { status: 'ok', ads: [], leads: [] } }), 'ok', 300, []],
  ['no leads at all', () => ({ history: { status: 'ok', ads: historyAds(), leads: [] } }), 'ok', 300, ['r1', 'a6', 'a1']],
];

for (const [name, makeOverrides, state, floor, adIds] of CLIENT_PAGE_CASES) {
  test(`client page need-replacement list: ${name} - same as the old inline code`, () => {
    const oldResult = oldClientPageBlock(clientPageInputs(makeOverrides()));
    const newResult = clientPageReplacement(clientPageInputs(makeOverrides()));
    // The four answers the old inline code gave are unchanged. targetState and defaultCpl
    // are new (18 Dec 2026) and have their own test below.
    const { cplTarget, replaceFloor, replaceState, zeroLeadAds } = newResult;
    assertSame(oldResult, { cplTarget, replaceFloor, replaceState, zeroLeadAds });
    assert.equal(newResult.replaceState, state);
    assert.equal(newResult.replaceFloor, floor);
    assert.deepEqual(newResult.zeroLeadAds.map((a) => a.adId), adIds);
  });
}

test('client page: the note says why the default is used, and the default is $100 (Karl, 2026-12-18)', () => {
  const set = clientPageReplacement(clientPageInputs());
  assert.equal(set.targetState, 'set');
  assert.equal(set.defaultCpl, 100);

  const notSet = clientPageReplacement(clientPageInputs({ verdicts: { state: 'ok', targets: {} } }));
  assert.equal(notSet.targetState, 'not_set');
  assert.equal(notSet.replaceFloor, 200);

  // Targets or the verdict could not be read: that is not the same as "no target set".
  for (const state of ['targets_unavailable', 'leads_unavailable', 'meta_unavailable']) {
    const notRead = clientPageReplacement(clientPageInputs({ verdicts: { state } }));
    assert.equal(notRead.targetState, 'not_read', state);
    assert.equal(notRead.replaceFloor, 200);
  }

  const loading = clientPageReplacement(clientPageInputs({ verdicts: null }));
  assert.equal(loading.targetState, 'loading');
});

test('need-replacement: the renamed ad keeps its lead, the paused and zero-spend ads are never listed', () => {
  const { zeroLeadAds } = clientPageReplacement(clientPageInputs());
  const ids = zeroLeadAds.map((a) => a.adId);
  assert.ok(!ids.includes('r1'), 'renamed ad: only $20 spent since its lead');
  assert.ok(!ids.includes('a3'), 'paused ad');
  assert.ok(!ids.includes('a4'), 'zero spend');
  assert.ok(!ids.includes('b1'), 'two days old and $85 spent');
  assert.equal(zeroLeadAds.find((a) => a.adId === 'a1').spendSinceLastLead, 350);
});

test('the two pages do not read the target the same way, and the move kept both', () => {
  // A verdict that is not ok yet carries targets: the overview ignores them (default
  // $100, floor $200), the client page uses them (target $50, floor $100, so a2 at $120
  // is listed there). Left as found.
  const verdict = { state: 'meta_unavailable', targets: { cpl: 50 } };
  const overview = overviewReplacementCount(overviewInputs({ verdicts: { [ACME.slug]: verdict } }));
  const clientPage = clientPageReplacement(clientPageInputs({ verdicts: verdict }));
  assert.equal(overview, 2);
  assert.equal(clientPage.zeroLeadAds.length, 3);
});

test('the verdict join and the need-replacement join treat a renamed ad differently, and the move kept both', () => {
  // Verdicts: exact ad name inside the campaign, so the old-name lead matches no ad.
  const report = buildClientReport({ ...routeInputs(), leadFns });
  assert.equal(byId(report, 'c4').unmatchedAdLeads, 1);
  assert.equal(byId(report, 'c4').ads.find((a) => a.adId === 'r1').leads, 0);
  // Need Replacement: the one ad in the lead's ad set holds every word of the old name.
  const ads = [pageAd({ adId: 'r1', adName: 'Old hook | video | extra words', campaignName: CAMPAIGN.renamed.name, adSetName: 'Set four', status: 'ACTIVE', dailyData: [day('2026-11-26', 900)] })];
  const leads = [pageLead({ campaignName: CAMPAIGN.renamed.name, adSetName: 'Set four', adName: 'Old hook | video', createdDate: '2026-11-27' })];
  const page = clientPageReplacement({ history: { status: 'ok', ads, leads }, verdicts: { state: 'ok', targets: { cpl: 150 } } });
  assert.deepEqual(page.zeroLeadAds, []); // the lead counted, so $0 spent since
});

// ---------- Where it can run ----------

test('report.js imports only the rule files with no imports of their own', () => {
  const source = readFileSync(new URL('../src/lib/report.js', import.meta.url), 'utf8');
  const imported = [...source.matchAll(/^\s*import\s[^;]*?from\s+['"]([^'"]+)['"]/gm)].map((m) => m[1]);
  assert.deepEqual(imported.sort(), ['./adGroups.js', './sheets.js', './verdict.js']);
  assert.equal(/\bimport\s*\(/.test(source), false, 'no dynamic import');
  assert.equal(/\brequire\s*\(/.test(source), false, 'no require');
  assert.equal(/\bprocess\./.test(source), false, 'no process, so it runs in the browser');
  for (const dep of imported) {
    const depSource = readFileSync(new URL(`../src/lib/${dep.slice(2)}`, import.meta.url), 'utf8');
    assert.equal(/^\s*import\s/m.test(depSource), false, `${dep} has no imports`);
    assert.equal(/\bprocess\./.test(depSource), false, `${dep} does not use process`);
  }
});

// =====================================================================================
// Second move: the date range, the ads as /api/campaigns sends them, and the one call a
// server job makes (buildClientCheck).
// =====================================================================================

// The code under test reads the clock (today, the last N days, metaFetchedAt), so these
// tests pin it. 02:00 UTC on 10 Dec 2026 is 1pm that day in Sydney.
const NOW = Date.parse('2026-12-10T02:00:00Z');
const pinClock = (t, now = NOW) => t.mock.timers.enable({ apis: ['Date'], now });

// ---------- rangeDays and today ----------

const RANGE_CASES = [
  ['since and until, both ends counted', { since: '2026-11-11', until: '2026-12-10', days: 30 }, 30],
  ['one day', { since: '2026-12-10', until: '2026-12-10', days: 30 }, 1],
  ['a range across the end of daylight saving', { since: '2026-03-28', until: '2026-04-10', days: 7 }, 14],
  ['no since and until', { since: null, until: null, days: 30 }, 30],
  ['only since', { since: '2026-11-11', until: null, days: 14 }, 14],
  ['only until', { since: null, until: '2026-12-10', days: 90 }, 90],
  ['days that is not a number', { since: null, until: null, days: NaN }, NaN],
  ['dates that are not dates', { since: 'abc', until: 'def', days: 30 }, NaN],
  ['until before since', { since: '2026-12-10', until: '2026-12-01', days: 30 }, -8],
];

for (const [name, input, expected] of RANGE_CASES) {
  test(`range days: ${name} - same as the old inline code`, () => {
    const oldResult = oldRangeDaysAndToday(input).rangeDays;
    const newResult = reportRangeDays(input);
    assert.ok(Object.is(newResult, oldResult));
    assert.ok(Object.is(newResult, expected));
  });
}

test('today is the Sydney date, same as the old inline code', (t) => {
  // 8pm UTC on the 9th is 7am on the 10th in Sydney.
  pinClock(t, Date.parse('2026-12-09T20:00:00Z'));
  assert.equal(sydneyToday(), oldRangeDaysAndToday({ days: 30 }).today);
  assert.equal(sydneyToday(), '2026-12-10');
  t.mock.timers.setTime(Date.parse('2026-06-30T13:59:00Z')); // 11:59pm on 30 June in Sydney
  assert.equal(sydneyToday(), oldRangeDaysAndToday({ days: 30 }).today);
  assert.equal(sydneyToday(), '2026-06-30');
});

// ---------- Ads as /api/campaigns sends them ----------

function adsInputs(overrides = {}) {
  return { client: ACME, rows: insightRows(), statusMap: statuses(), adSets: adSetMap(), ...overrides };
}

const ADS_CASES = [
  ['the full account', () => ({}), 'ok'],
  ['ad statuses could not be read', () => ({ statusMap: null }), 'ok'],
  ['ad sets could not be read', () => ({ adSets: null }), 'ok'],
  ['Meta returned no rows', () => ({ rows: [] }), 'ok'],
  ['no rows and no statuses', () => ({ rows: [], statusMap: null, adSets: null }), 'ok'],
  ['insights could not be read', () => ({ rows: null }), 'error'],
  ['a client with no ad account', () => ({ client: NO_ACCOUNT }), 'no_account'],
  ['no ad account wins over failed insights', () => ({ client: NO_ACCOUNT, rows: null }), 'no_account'],
];

for (const [name, makeOverrides, metaStatus] of ADS_CASES) {
  test(`client ads: ${name} - same as the old inline code`, (t) => {
    pinClock(t);
    const oldResult = oldFetchClientAds(adsInputs(makeOverrides()));
    const newResult = buildClientAds({ ...adsInputs(makeOverrides()), metaFns });
    assertSame(oldResult, newResult);
    assert.equal(newResult.metaStatus, metaStatus);
  });
}

test('client ads: the fixture holds real statuses, a new ad with no spend, and the summary', (t) => {
  pinClock(t);
  const result = buildClientAds({ ...adsInputs(), metaFns });
  const ad = (id) => result.ads.find((a) => a.adId === id);
  assert.equal(ad('a1').status, 'ACTIVE');
  assert.equal(ad('a1').totalSpend, 600);
  assert.equal(ad('a3').status, 'PAUSED');
  assert.equal(ad('p1').status, 'PAUSED'); // CAMPAIGN_PAUSED in Meta
  assert.equal(ad('a4').totalSpend, 0); // live, never spent: added from the status list
  assert.equal(ad('a4').adSetName, 'Set two');
  assert.equal(result.summary.activeAds, result.ads.filter((a) => a.status === 'ACTIVE').length);
  assert.equal(result.summary.totalSpend, 4490);
  assert.equal(result.metaFetchedAt, '2026-12-10T02:00:00.000Z');
  assert.equal(result.rawRows.length, insightRows().length);
});

test('client ads: only a client with no ad account is answered before Meta is read', () => {
  assert.deepStrictEqual(clientAdsBeforeMeta(NO_ACCOUNT), oldFetchClientAds({ client: NO_ACCOUNT }));
  assert.equal(clientAdsBeforeMeta(ACME), null);
});

// ---------- buildClientCheck: one client, from fetched inputs to both answers ----------

// The last 12 months of insight rows: the 30-day rows, and what happened before and since.
function rangeRows() {
  return [
    ...insightRows(),
    // "Hook one" had leads on 21 and 25 Nov, then went quiet: $250 + $200 since.
    row('2026-12-03', CAMPAIGN.main, 'a1', 'Hook one | image', 's1', 'Set one', 200),
    // Active, $400 and never a lead.
    row('2026-12-04', CAMPAIGN.main, 'a7', 'Hook seven | image', 's1', 'Set one', 400),
    // Paused, and $500 over the floor since its last lead: needs no action.
    row('2026-12-02', CAMPAIGN.main, 'a3', 'Hook three | image', 's2', 'Set two', 500),
  ];
}

function historyRows() {
  return [
    row('2026-06-15', CAMPAIGN.main, 'a1', 'Hook one | image', 's1', 'Set one', 80),
    row('2026-07-01', CAMPAIGN.main, 'a2', 'Hook two | video', 's1', 'Set one', 60),
    row('2026-08-20', CAMPAIGN.paused, 'p1', 'Paused hook | image', 's8', 'Set eight', 300),
    ...rangeRows(),
  ];
}

function checkStatuses() {
  const map = statuses();
  map.set('a7', statusInfo('Hook seven | image', 'ACTIVE', CAMPAIGN.main, 's1'));
  return map;
}

function allPaused() {
  const map = checkStatuses();
  for (const [id, info] of map) map.set(id, { ...info, effectiveStatus: 'PAUSED' });
  return map;
}

function checkInputs(overrides = {}) {
  return {
    client: ACME,
    allLeadsWithStatus: fulfilled({
      leads: trackerLeads(),
      tabStatus: { [ACME.slug]: 'ok', 'other-co': 'ok' },
      tabUnreadable: { [ACME.slug]: 0 },
    }),
    allSettings: fulfilled({ [ACME.slug]: { ...TARGETS }, 'other-co': { cpl: 10 } }),
    metaInsights: rangeRows(),
    metaInsightsHistory: historyRows(),
    metaAdStatuses: checkStatuses(),
    metaCampaigns: campaignsMeta(),
    metaAdSets: adSetMap(),
    since: null,
    until: null,
    days: 30,
    ...overrides,
  };
}

/** The old web path and the new single call, each on its own freshly built inputs. */
function bothChecks(makeOverrides = () => ({})) {
  const oldResult = oldDashboardForClient(checkInputs(makeOverrides()));
  const newResult = buildClientCheck({ ...checkInputs(makeOverrides()), leadFns, metaFns });
  return { oldResult, newResult };
}

// The browser gets every answer as JSON, so that is the form compared.
function assertSameJson(oldResult, newResult) {
  assert.equal(JSON.stringify(newResult), JSON.stringify(oldResult));
  assert.deepStrictEqual(JSON.parse(JSON.stringify(newResult)), JSON.parse(JSON.stringify(oldResult)));
}

test('client check: a non-empty Need Replacement list, same as the dashboard', (t) => {
  pinClock(t);
  const { oldResult, newResult } = bothChecks();
  assertSameJson(oldResult, newResult);

  const { verdictReport, replacement } = newResult;
  assert.equal(verdictReport.state, 'ok');
  assert.equal(verdictReport.rangeDays, 30);
  assert.equal(replacement.state, 'ok');
  // The ad with earlier leads that went quiet is in; the highest spend since comes first.
  assert.deepEqual(replacement.ads.map((a) => a.adId), ['a1', 'a7']);
  const quiet = replacement.ads[0];
  assert.equal(quiet.totalLeads, 3); // two in the last 30 days and one on 1 Oct
  assert.equal(quiet.lastLeadDate, '2026-11-25');
  assert.equal(quiet.spendSinceLastLead, 450);
  assert.equal(replacement.ads[1].totalLeads, 0);
  assert.equal(replacement.ads[1].spendSinceLastLead, 400);
  // Paused ads over the floor are left out: a3 ($500 since its lead), p1 ($1,500, no lead).
  assert.ok(!replacement.ads.some((a) => a.adId === 'a3' || a.adId === 'p1'));
  assert.equal(replacement.count, 2);
});

test('client check: a client with zero active ads counts 0, same as the dashboard', (t) => {
  pinClock(t);
  const { oldResult, newResult } = bothChecks(() => ({ metaAdStatuses: allPaused() }));
  assertSameJson(oldResult, newResult);
  assert.deepEqual(newResult.replacement, { state: 'ok', ads: [], count: 0 });
  assert.equal(newResult.verdictReport.state, 'ok');
});

const CHECK_CASES = [
  ['a custom date range', () => ({ since: SINCE, until: UNTIL }), { state: 'ok', ids: ['a1', 'a7'], count: 2, verdict: 'ok' }],
  ['a range under 5 days', () => ({ since: '2026-12-08', until: '2026-12-10' }), { state: 'ok', ids: ['a1', 'a7'], count: 2, verdict: 'ok' }],
  ['no targets for the client', () => ({ allSettings: fulfilled({}) }), { state: 'ok', ids: ['a1', 'a7'], count: 2, verdict: 'ok' }],
  ['targets failed to load', () => ({ allSettings: rejected(new Error('made-up error')) }), { state: 'ok', ids: ['a1', 'a7'], count: 2, verdict: 'targets_unavailable' }],
  ['the 12-month Meta read failed', () => ({ metaInsightsHistory: null }), { state: 'error', ids: [], count: null, verdict: 'ok' }],
  ['the Meta read for the range failed', () => ({ metaInsights: null }), { state: 'ok', ids: [], count: null, verdict: 'meta_unavailable' }],
  ['both Meta insight reads failed', () => ({ metaInsights: null, metaInsightsHistory: null }), { state: 'ok', ids: [], count: null, verdict: 'meta_unavailable' }],
  ['the campaign list could not be read', () => ({ metaCampaigns: null }), { state: 'ok', ids: ['a1', 'a7'], count: 2, verdict: 'meta_unavailable' }],
  ['the tracker read failed', () => ({ allLeadsWithStatus: rejected(new Error('made-up error')) }), { state: 'error', ids: [], count: null, verdict: 'leads_unavailable' }],
  ['this client tab failed to load', () => ({ allLeadsWithStatus: fulfilled({ leads: trackerLeads(), tabStatus: { [ACME.slug]: 'error' }, tabUnreadable: {} }) }), { state: 'error', ids: [], count: null, verdict: 'leads_unavailable' }],
  ['no leads in the tracker', () => ({ allLeadsWithStatus: fulfilled({ leads: [], tabStatus: { [ACME.slug]: 'ok' }, tabUnreadable: {} }) }), null],
  ['ad statuses could not be read', () => ({ metaAdStatuses: null }), null],
  ['ad sets could not be read', () => ({ metaAdSets: null }), { state: 'ok', ids: ['a1', 'a7'], count: 2, verdict: 'ok' }],
  ['Meta returned no rows at all', () => ({ metaInsights: [], metaInsightsHistory: [] }), null],
  ['nothing spent in the range, but the 12 months hold spend', () => ({ metaInsights: [] }), null],
  ['a client with no ad account', () => ({ client: NO_ACCOUNT }), { state: 'ok', ids: [], count: null, verdict: 'no_account' }],
];

for (const [name, makeOverrides, expected] of CHECK_CASES) {
  test(`client check: ${name} - same as the dashboard`, (t) => {
    pinClock(t);
    const { oldResult, newResult } = bothChecks(makeOverrides);
    assertSameJson(oldResult, newResult);
    if (expected) {
      assert.equal(newResult.replacement.state, expected.state);
      assert.deepEqual(newResult.replacement.ads.map((a) => a.adId), expected.ids);
      assert.strictEqual(newResult.replacement.count, expected.count);
      assert.equal(newResult.verdictReport.state, expected.verdict);
    }
  });
}

test('client check: each answer is the moved function\'s own answer', (t) => {
  pinClock(t);
  const inputs = checkInputs();
  const { verdictReport, replacement } = buildClientCheck({ ...inputs, leadFns, metaFns });
  const direct = buildClientReport({
    client: inputs.client,
    settingsResult: inputs.allSettings,
    leadsResult: inputs.allLeadsWithStatus,
    rows: inputs.metaInsights,
    statusMap: inputs.metaAdStatuses,
    campaignsMeta: inputs.metaCampaigns,
    adSets: inputs.metaAdSets,
    since: null,
    until: null,
    days: 30,
    rangeDays: reportRangeDays({ since: null, until: null, days: 30 }),
    today: sydneyToday(),
    leadFns,
  });
  assertSame(direct, verdictReport);
  assert.equal(replacement.count, replacement.ads.length);
});
