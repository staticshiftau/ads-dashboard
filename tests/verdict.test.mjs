import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  campaignVerdict,
  adWarnings,
  stopWarning,
  buildCampaignReports,
  validateTargets,
} from '../src/lib/verdict.js';

const T = {
  costPerMeeting: 400,
  costPerQualifiedMeeting: 500,
  cpl: 150,
  callQualifiedRate: 70,
  leadQualifiedRate: 60,
};
const base = {
  spend: 2000,
  leads: 20,
  qualifiedLeads: 15,
  meetings: 5,
  qualifiedMeetings: 4,
  lpBookings: 2,
  sdrBookings: 3,
  daysSinceStart: 30,
  rangeDays: 30,
};

// --- AC6: one test per branch ---
test('range under 5 days gives no verdict', () => {
  const v = campaignVerdict({ ...base, rangeDays: 3 }, T);
  assert.equal(v.code, 'range_too_short');
  assert.equal(v.actionable, false);
});

test('campaign under 5 days old: do not touch', () => {
  const v = campaignVerdict({ ...base, daysSinceStart: 2 }, T);
  assert.equal(v.code, 'dont_touch');
  assert.match(v.label, /day 3 of 5/);
  assert.equal(v.actionable, false);
});

test('cost per meeting and qualified rate at KPI: on KPI', () => {
  const v = campaignVerdict(base, T); // $400 per meeting, 80% qualified
  assert.equal(v.code, 'on_kpi');
  assert.equal(v.actionable, false);
});

test('cost per meeting at KPI but call-qualified rate under: lead quality', () => {
  const v = campaignVerdict({ ...base, qualifiedMeetings: 2 }, T); // 40%
  assert.equal(v.code, 'lead_quality');
  assert.equal(v.actionable, true);
});

test('cost per meeting off KPI and CPL over target: improve CPL', () => {
  const v = campaignVerdict({ ...base, meetings: 2, qualifiedMeetings: 2, leads: 10, qualifiedLeads: 8 }, T);
  assert.equal(v.code, 'improve_cpl'); // $1000 per meeting, $200 CPL
});

test('cost per meeting off, CPL fine, lead-qualified rate under: lead quality', () => {
  const v = campaignVerdict({ ...base, meetings: 2, qualifiedMeetings: 2, qualifiedLeads: 8 }, T); // 40%
  assert.equal(v.code, 'lead_quality');
});

test('cost per meeting off, CPL and lead quality fine: booking rate', () => {
  const v = campaignVerdict({ ...base, meetings: 2, qualifiedMeetings: 2, lpBookings: 1, sdrBookings: 1 }, T);
  assert.equal(v.code, 'booking_rate');
  assert.match(v.detail, /landing page 1/i);
  assert.match(v.detail, /SDR 1/);
});

// --- edge cases ---
test('no booked meetings counts as off KPI, not a divide by zero', () => {
  const v = campaignVerdict({ ...base, meetings: 0, qualifiedMeetings: 0, lpBookings: 0, sdrBookings: 0 }, T);
  assert.equal(v.code, 'booking_rate');
});

test('spend with zero leads: improve CPL', () => {
  const v = campaignVerdict(
    { ...base, leads: 0, qualifiedLeads: 0, meetings: 0, qualifiedMeetings: 0 },
    T
  );
  assert.equal(v.code, 'improve_cpl');
});

// --- AC7: blank targets ---
test('no targets at all: set targets', () => {
  const v = campaignVerdict(base, {});
  assert.equal(v.code, 'set_targets');
  assert.equal(v.actionable, false);
});

test('blank CPL target is skipped and named', () => {
  const v = campaignVerdict({ ...base, meetings: 2, qualifiedMeetings: 2, leads: 10, qualifiedLeads: 8 }, { ...T, cpl: null });
  assert.equal(v.code, 'booking_rate');
  assert.ok(v.missing.includes('cost per lead'));
});

test('blank call-qualified target is named when on KPI', () => {
  const v = campaignVerdict(base, { ...T, callQualifiedRate: null });
  assert.equal(v.code, 'on_kpi');
  assert.ok(v.missing.includes('call-qualified rate'));
});

// --- AC10-12: ad warnings ---
const actionable = { code: 'booking_rate', actionable: true };
const ads = [
  { adId: '1', adName: 'A', status: 'ACTIVE', statusKnown: true, spend: 600, leads: 4, meetings: 0 },
  { adId: '2', adName: 'B', status: 'ACTIVE', statusKnown: true, spend: 300, leads: 3, meetings: 0 },
  { adId: '3', adName: 'C', status: 'ACTIVE', statusKnown: true, spend: 700, leads: 5, meetings: 2 },
  { adId: '4', adName: 'D', status: 'PAUSED', statusKnown: true, spend: 900, leads: 1, meetings: 0 },
];

test('flags active ads past target with no meetings', () => {
  const w = adWarnings({ verdict: actionable, ads, targets: T, statusOk: true, unmatchedMeetings: 0 });
  assert.equal(w.state, 'flagged');
  assert.deepEqual(w.ads.map((a) => a.adName), ['A']);
});

test('paused ads are never suggested', () => {
  const w = adWarnings({ verdict: actionable, ads, targets: T, statusOk: true, unmatchedMeetings: 0 });
  assert.ok(!w.ads.some((a) => a.adName === 'D'));
});

test('an ad whose status is only the placeholder is not flagged', () => {
  const w = adWarnings({
    verdict: actionable,
    ads: [{ ...ads[0], statusKnown: false }, ads[2]],
    targets: T,
    statusOk: true,
    unmatchedMeetings: 0,
  });
  assert.equal(w.state, 'none');
});

test('no ad warnings when the campaign is on KPI or held', () => {
  for (const code of ['on_kpi', 'dont_touch']) {
    const w = adWarnings({ verdict: { code, actionable: false }, ads, targets: T, statusOk: true, unmatchedMeetings: 0 });
    assert.equal(w.state, 'none');
    assert.equal(w.ads.length, 0);
  }
});

test('status fetch failed: status unavailable, nothing flagged', () => {
  const w = adWarnings({ verdict: actionable, ads, targets: T, statusOk: false, unmatchedMeetings: 0 });
  assert.equal(w.state, 'status_unavailable');
  assert.equal(w.ads.length, 0);
});

test('no qualified-meeting target: ad warnings do not run', () => {
  const w = adWarnings({ verdict: actionable, ads, targets: { ...T, costPerQualifiedMeeting: null }, statusOk: true, unmatchedMeetings: 0 });
  assert.equal(w.state, 'no_target');
});

test('unmatched booked meetings in the campaign block ad flags', () => {
  const w = adWarnings({ verdict: actionable, ads, targets: T, statusOk: true, unmatchedMeetings: 1 });
  assert.equal(w.state, 'unmatched');
  assert.equal(w.ads.length, 0);
});

test('every active ad past target: stop-or-rebuild note, not a list', () => {
  const w = adWarnings({ verdict: actionable, ads: [ads[0], { ...ads[1], spend: 800 }, ads[3]], targets: T, statusOk: true, unmatchedMeetings: 0 });
  assert.equal(w.state, 'all');
});

// --- AC13: stop warning ---
test('stop warning at 2x target with no qualified meetings', () => {
  assert.equal(stopWarning({ verdict: actionable, spend: 1000, qualifiedMeetings: 0, targets: T }), true);
  assert.equal(stopWarning({ verdict: actionable, spend: 999, qualifiedMeetings: 0, targets: T }), false);
});

test('stop warning also fires with qualified meetings when each costs 2x target or more', () => {
  // target $500: 1 meeting for $5000 = $5000 each; 3 for $3000 = $1000 each; 3 for $2999 is under 2x
  assert.equal(stopWarning({ verdict: actionable, spend: 5000, qualifiedMeetings: 1, targets: T }), true);
  assert.equal(stopWarning({ verdict: actionable, spend: 3000, qualifiedMeetings: 3, targets: T }), true);
  assert.equal(stopWarning({ verdict: actionable, spend: 2999, qualifiedMeetings: 3, targets: T }), false);
  assert.equal(stopWarning({ verdict: actionable, spend: 900, qualifiedMeetings: 1, targets: T }), false);
});

test('a campaign on KPI never gets a stop warning', () => {
  assert.equal(stopWarning({ verdict: { code: 'on_kpi', actionable: false }, spend: 5000, qualifiedMeetings: 1, targets: T }), false);
});

test('no stop warning inside the 5-day window or without a target', () => {
  assert.equal(stopWarning({ verdict: { code: 'dont_touch', actionable: false }, spend: 5000, qualifiedMeetings: 0, targets: T }), false);
  assert.equal(stopWarning({ verdict: actionable, spend: 5000, qualifiedMeetings: 0, targets: { ...T, costPerQualifiedMeeting: null } }), false);
});

// --- AC7a + shared join ---
const today = '2026-11-10';
const rows = [
  { 'Campaign ID': 'c1', 'Campaign Name': 'Camp One', 'Ad ID': '1', 'Ad Name': 'A', Spend: 600 },
  { 'Campaign ID': 'c1', 'Campaign Name': 'Camp One', 'Ad ID': '3', 'Ad Name': 'C', Spend: 700 },
  { 'Campaign ID': 'c1', 'Campaign Name': 'Camp One renamed', 'Ad ID': '3', 'Ad Name': 'C', Spend: 100 },
];
const adList = [
  { adId: '1', adName: 'A', campaignId: 'c1', status: 'ACTIVE', statusKnown: true },
  { adId: '3', adName: 'C', campaignId: 'c1', status: 'ACTIVE', statusKnown: true },
];
const lead = (o) => ({ campaignName: 'Camp One', adName: 'C', qualified: true, meetingBooked: false, qualifiedMeeting: false, pickUpStatus: '', ...o });
const meta = { c1: { name: 'Camp One renamed', startTime: '2026-09-01T00:00:00+1000' } };

test('a renamed campaign stays one row, grouped by campaign id', () => {
  const r = buildCampaignReports({ rows, ads: adList, leads: [lead({}), lead({ campaignName: 'Camp One renamed' })], campaignsMeta: meta, targets: T, rangeDays: 30, today, statusOk: true, accountId: 'act_123' });
  assert.equal(r.campaigns.length, 1);
  assert.equal(r.campaigns[0].spend, 1400);
  assert.equal(r.campaigns[0].leads, 2);
  assert.equal(r.campaigns[0].name, 'Camp One renamed');
  assert.match(r.campaigns[0].link, /act=123/);
  assert.match(r.campaigns[0].link, /c1/);
});

test('leads that match no campaign are counted once at client level', () => {
  const r = buildCampaignReports({ rows, ads: adList, leads: [lead({ campaignName: 'Something else' })], campaignsMeta: meta, targets: T, rangeDays: 30, today, statusOk: true, accountId: 'act_123' });
  assert.equal(r.unmatchedLeads, 1);
  assert.equal(r.campaigns[0].leads, 0);
});

test('campaign with spend but no tracker leads still gets a verdict', () => {
  const r = buildCampaignReports({ rows, ads: adList, leads: [], campaignsMeta: meta, targets: T, rangeDays: 30, today, statusOk: true, accountId: 'act_123' });
  assert.equal(r.campaigns[0].verdict.code, 'improve_cpl');
  assert.equal(r.campaigns[0].stop, true);
});

test('a booked meeting on a lead whose ad name matches no ad blocks ad flags', () => {
  const r = buildCampaignReports({ rows, ads: adList, leads: [lead({ adName: 'Old name', meetingBooked: true, qualifiedMeeting: true })], campaignsMeta: meta, targets: T, rangeDays: 30, today, statusOk: true, accountId: 'act_123' });
  assert.equal(r.campaigns[0].adWarning.state, 'unmatched');
});

test('landing page v SDR split follows the pick_up rule', () => {
  const r = buildCampaignReports({ rows, ads: adList, leads: [lead({ meetingBooked: true }), lead({ meetingBooked: true, pickUpStatus: 'TRUE' })], campaignsMeta: meta, targets: T, rangeDays: 30, today, statusOk: true, accountId: 'act_123' });
  assert.equal(r.campaigns[0].lpBookings, 1);
  assert.equal(r.campaigns[0].sdrBookings, 1);
});

test('a booking the setter never reached ("No pickup yet" or FALSE) is a landing page booking', () => {
  const r = buildCampaignReports({ rows, ads: adList, leads: [
    lead({ meetingBooked: true, pickUpStatus: 'No pickup yet' }),
    lead({ meetingBooked: true, pickUpStatus: 'FALSE' }),
    lead({ meetingBooked: true, pickUpStatus: 'Follow up' }),
  ], campaignsMeta: meta, targets: T, rangeDays: 30, today, statusOk: true, accountId: 'act_123' });
  assert.equal(r.campaigns[0].lpBookings, 2);
  assert.equal(r.campaigns[0].sdrBookings, 1);
});

test('warning count adds ad warnings and stop warnings', () => {
  const r = buildCampaignReports({ rows, ads: adList, leads: [], campaignsMeta: meta, targets: T, rangeDays: 30, today, statusOk: true, accountId: 'act_123' });
  assert.equal(r.warningCount, 2); // every active ad past target (one note) + stop
});

// --- AC3: validation ---
test('targets: blanks allowed, zero, negative and text rejected', () => {
  assert.deepEqual(validateTargets({ cpl: '', costPerMeeting: '400' }).values, {
    costPerMeeting: 400, costPerQualifiedMeeting: null, cpl: null, callQualifiedRate: null, leadQualifiedRate: null,
  });
  assert.ok(validateTargets({ cpl: '0' }).error);
  assert.ok(validateTargets({ cpl: '-5' }).error);
  assert.ok(validateTargets({ cpl: 'abc' }).error);
  assert.ok(validateTargets({ callQualifiedRate: '140' }).error);
});

// --- Slice 1 AC16: no warnings on a campaign that is already paused ---
const reportWith = (effectiveStatus) =>
  buildCampaignReports({ rows, ads: adList, leads: [], campaignsMeta: { c1: { ...meta.c1, effectiveStatus } }, targets: T, rangeDays: 30, today, statusOk: true, accountId: 'act_123' });

for (const status of ['PAUSED', 'ARCHIVED', 'DELETED']) {
  test(`a ${status} campaign gets no ad or stop warning and adds nothing to the count`, () => {
    const r = reportWith(status);
    const c = r.campaigns[0];
    assert.equal(c.paused, true);
    assert.equal(c.stop, false);
    assert.equal(c.adWarning.state, 'campaign_paused');
    assert.deepEqual(c.adWarning.ads, []);
    assert.equal(r.warningCount, 0);
    // The verdict and the numbers still show
    assert.equal(c.verdict.code, 'improve_cpl');
    assert.equal(c.spend, 1400);
  });
}

for (const status of ['ACTIVE', 'WITH_ISSUES', 'IN_PROCESS', undefined]) {
  test(`a campaign with status ${status ?? 'missing'} keeps its warnings`, () => {
    const r = reportWith(status);
    const c = r.campaigns[0];
    assert.equal(c.paused, false);
    assert.equal(c.stop, true);
    assert.equal(r.warningCount, 2);
  });
}

// --- AC5 (phase one) and Slice 1 AC13: failed reads throw, never read as "no data" ---
// Sheets are read through the service account. These tests swap in a fake client.
import { readAllSettings } from '../src/lib/settings.js';
import { fetchAllLeadsWithStatus } from '../src/lib/leads.js';
import { fetchNotes } from '../src/lib/notes.js';
import { setSheetsClientForTests } from '../src/lib/google.js';

/** A fake Sheets client. `tabs` maps tab title -> rows, or an Error to throw. */
const fakeSheets = (tabs) => ({
  spreadsheets: {
    values: {
      batchGet: async ({ ranges }) => {
        const valueRanges = ranges.map((r) => {
          const title = r.replace(/^'|'$/g, '').replace(/''/g, "'");
          const v = tabs[title];
          if (v === undefined) throw new Error(`Unable to parse range: ${r}`);
          if (v instanceof Error) throw v;
          return { range: r, values: v };
        });
        return { data: { valueRanges } };
      },
    },
  },
});
const withSheets = async (tabs, fn) => {
  setSheetsClientForTests(fakeSheets(tabs));
  try {
    return await fn();
  } finally {
    setSheetsClientForTests(null);
  }
};
const withEnv = async (vars, fn) => {
  const old = {};
  for (const k of Object.keys(vars)) {
    old[k] = process.env[k];
    if (vars[k] === undefined) delete process.env[k];
    else process.env[k] = vars[k];
  }
  try {
    return await fn();
  } finally {
    for (const k of Object.keys(old)) {
      if (old[k] === undefined) delete process.env[k];
      else process.env[k] = old[k];
    }
  }
};
const SETTINGS_COLS = ['Date', 'Client', 'CostPerMeeting', 'CostPerQualifiedMeeting', 'CPL', 'CallQualifiedRate', 'LeadQualifiedRate'];
const LEAD_COLS = ['created_time', 'ad_name', 'campaign_name', 'phone'];
const leadTab = [LEAD_COLS, ['2026-11-01T00:00:00+0000', 'Ad', 'X', '61400000000']];

test('google: missing service account credentials throw', async () => {
  await withEnv({ GOOGLE_SERVICE_ACCOUNT_EMAIL: undefined, GOOGLE_PRIVATE_KEY: undefined }, async () => {
    await assert.rejects(readAllSettings(), /Settings read failed: Google service account not configured/);
    await assert.rejects(fetchNotes('x'), /service account not configured/);
    const { tabStatus } = await fetchAllLeadsWithStatus();
    assert.ok(Object.values(tabStatus).every((s) => s === 'error'));
  });
});

test('settings: Sheets API error throws', async () => {
  await withSheets({ Settings: new Error('500 backend error') }, async () => {
    await assert.rejects(readAllSettings(), /Settings read failed/);
  });
});

test('settings: missing tab throws', async () => {
  await withSheets({}, async () => {
    await assert.rejects(readAllSettings(), /Settings read failed/);
  });
});

test('settings: wrong headers (no Client column) throws', async () => {
  await withSheets({ Settings: [['Date', 'Note'], ['1/1/2026', 'hi']] }, async () => {
    await assert.rejects(readAllSettings(), /missing or has the wrong headers/);
  });
});

test('settings: the last row per client wins and blanks stay blank', async () => {
  await withSheets(
    {
      Settings: [
        SETTINGS_COLS,
        ['01/11/2026, 09:00', 'execlenz', 300, 400, 100, 70, 60],
        ['02/11/2026, 09:00', 'nine-advisory', '', 600, 82],
        ['03/11/2026, 09:00', 'execlenz', '', 500, 150, '', ''],
      ],
    },
    async () => {
      const all = await readAllSettings();
      assert.deepEqual(all.execlenz, { costPerMeeting: null, costPerQualifiedMeeting: 500, cpl: 150, callQualifiedRate: null, leadQualifiedRate: null });
      assert.equal(all['nine-advisory'].cpl, 82);
      assert.equal(all['nine-advisory'].callQualifiedRate, null);
    }
  );
});

test('settings: a formatted "$150.00" or "40%" target still reads as a number', async () => {
  await withSheets({ Settings: [SETTINGS_COLS, ['x', 'nine-advisory', '', '$350.00', '$1,150', '40%', '']] }, async () => {
    const all = await readAllSettings();
    assert.equal(all['nine-advisory'].costPerQualifiedMeeting, 350);
    assert.equal(all['nine-advisory'].cpl, 1150);
    assert.equal(all['nine-advisory'].callQualifiedRate, 40);
  });
});

test('notes: Sheets API error throws, never an empty list', async () => {
  await withSheets({ Notes: new Error('500 backend error') }, async () => {
    await assert.rejects(fetchNotes('nine-advisory'));
  });
});

test('notes: wrong headers throw; good rows come back newest first', async () => {
  await withSheets({ Notes: [['Date', 'Thing'], ['1/1/2026', 'x']] }, async () => {
    await assert.rejects(fetchNotes('x'), /missing its Client or Note header/);
  });
  await withSheets(
    { Notes: [['Date', 'Client', 'Note'], ['1/11/2026', 'nine-advisory', 'first'], ['2/11/2026', 'execlenz', 'other'], ['3/11/2026', 'nine-advisory', 'second']] },
    async () => {
      const notes = await fetchNotes('nine-advisory');
      assert.deepEqual(notes.map((n) => n.note), ['second', 'first']);
    }
  );
});

// --- AC5a (phase one): a tab that fails to load is reported, not read as zero leads ---
test('leads: a failed tab is marked error and the others still load', async () => {
  await withSheets(
    {
      'Static Shift': leadTab,
      'Angela Henderson': leadTab,
      'Nine Advisory': new Error('network down'),
      Execlenz: [['Date', 'Client', 'Note'], ['1/1/2026', 'x', 'y']], // wrong tab: missing headers
    },
    async () => {
      const { leads, tabStatus } = await fetchAllLeadsWithStatus();
      assert.equal(tabStatus['nine-advisory'], 'error');
      assert.equal(tabStatus.execlenz, 'error');
      assert.equal(tabStatus['static-shift'], 'ok');
      assert.equal(tabStatus['ange-henderson'], 'ok');
      assert.ok(leads.length > 0);
      assert.ok(!leads.some((l) => l._clientSlug === 'nine-advisory'));
    }
  );
});

test('leads: one batch read when every tab is fine, with unreadable rows counted', async () => {
  let calls = 0;
  const tabs = {
    'Static Shift': leadTab,
    'Angela Henderson': leadTab,
    'Nine Advisory': [...leadTab, ['Someone typed a name here', '', '', '']],
    Execlenz: leadTab,
  };
  const client = fakeSheets(tabs);
  const realBatch = client.spreadsheets.values.batchGet;
  client.spreadsheets.values.batchGet = async (args) => {
    calls++;
    return realBatch(args);
  };
  setSheetsClientForTests(client);
  try {
    const { tabStatus, tabUnreadable } = await fetchAllLeadsWithStatus();
    assert.equal(calls, 1);
    assert.ok(Object.values(tabStatus).every((s) => s === 'ok'));
    assert.equal(tabUnreadable['nine-advisory'], 1);
    assert.equal(tabUnreadable['static-shift'], 0);
  } finally {
    setSheetsClientForTests(null);
  }
});

// --- Meeting outcomes AC7: verdicts read the wider booking count through the same flags ---
test('a no-show booked a week ahead counts for the campaign; an unqualified no-show and a quick cancellation do not', async () => {
  const { parseLead } = await import('../src/lib/leads.js');
  const tracker = (o) => parseLead({ created_time: '2026-11-01T00:00:00+0000', campaign_name: 'Camp One', ad_name: 'C', ...o });
  const r = buildCampaignReports({
    rows,
    ads: adList,
    leads: [
      tracker({ discovery: 'No Show', pick_up: 'TRUE', call_booked_date: '01/11/2026', call_scheduled_for: '08/11/2026' }),
      tracker({ discovery: 'No Show', pick_up: 'Unqualified', call_booked_date: '01/11/2026', call_scheduled_for: '08/11/2026' }),
      tracker({ discovery: 'Cancelled', pick_up: 'TRUE', call_booked_date: '01/11/2026', call_scheduled_for: '03/11/2026' }),
    ],
    campaignsMeta: meta, targets: T, rangeDays: 30, today, statusOk: true, accountId: 'act_123',
  });
  assert.equal(r.campaigns[0].leads, 3);
  assert.equal(r.campaigns[0].meetings, 1);
  assert.equal(r.campaigns[0].qualifiedMeetings, 1);
});

// --- Two ads in one campaign sharing a name (Karl, 2026-11-20) ---
const twinRows = [
  { 'Campaign ID': 'c1', 'Campaign Name': 'Camp One', 'Ad ID': '1', 'Ad Name': 'A', 'Ad Set Name': 'Set one', Spend: 600 },
  { 'Campaign ID': 'c1', 'Campaign Name': 'Camp One', 'Ad ID': '2', 'Ad Name': 'A', 'Ad Set Name': 'Set two', Spend: 300 },
  { 'Campaign ID': 'c1', 'Campaign Name': 'Camp One', 'Ad ID': '3', 'Ad Name': 'C', 'Ad Set Name': 'Set one', Spend: 700 },
];
const twinAds = [
  { adId: '1', adName: 'A', campaignId: 'c1', status: 'ACTIVE', statusKnown: true },
  { adId: '2', adName: 'A', campaignId: 'c1', status: 'ACTIVE', statusKnown: true },
  { adId: '3', adName: 'C', campaignId: 'c1', status: 'ACTIVE', statusKnown: true },
];
const twinReport = (leads) => buildCampaignReports({ rows: twinRows, ads: twinAds, leads, campaignsMeta: meta, targets: T, rangeDays: 30, today, statusOk: true, accountId: 'act_123' }).campaigns[0];
const adRow = (c, id) => c.ads.find((a) => a.adId === id);

test('same-named ads: a lead is counted on one ad only, by ad set', () => {
  const c = twinReport([
    lead({ adName: 'A', adSetName: 'Set two', meetingBooked: true, qualifiedMeeting: true }),
    lead({ adName: 'A', adSetName: 'Set one' }),
  ]);
  assert.equal(c.meetings, 1);
  assert.equal(adRow(c, '2').meetings, 1);
  assert.equal(adRow(c, '2').leads, 1);
  assert.equal(adRow(c, '1').meetings, 0);
  assert.equal(adRow(c, '1').leads, 1);
  assert.equal(c.ads.reduce((s, a) => s + a.meetings, 0), c.meetings);
  assert.equal(c.ads.reduce((s, a) => s + a.leads, 0), c.leads);
});

test('same-named ads: with no ad set to go on, the lead goes to the bigger spender', () => {
  const c = twinReport([
    lead({ adName: 'A', meetingBooked: true, qualifiedMeeting: true }),
    lead({ adName: 'A', adSetName: 'An old ad set name', meetingBooked: true, qualifiedMeeting: true }),
  ]);
  assert.equal(adRow(c, '1').meetings, 2);
  assert.equal(adRow(c, '2').meetings, 0);
  assert.equal(c.ads.reduce((s, a) => s + a.meetings, 0), c.meetings);
});

test('same-named ads: neither is flagged for switch-off while the name has a meeting', () => {
  // Ad 1 has spent past target with no meeting of its own, but its twin has one and
  // the tracker cannot always tell twins apart. Ad 3 has no twin and is flagged.
  const c = twinReport([lead({ adName: 'A', adSetName: 'Set two', meetingBooked: true, qualifiedMeeting: true })]);
  assert.equal(c.adWarning.state, 'flagged');
  assert.deepEqual(c.adWarning.ads.map((a) => a.adId), ['3']);
  assert.equal(adRow(c, '1').sharedNameMeetings, 1);
});

test('same-named ads: with no meeting on the name, the one past target is flagged as before', () => {
  const c = twinReport([lead({ adName: 'C', meetingBooked: true, qualifiedMeeting: true })]);
  assert.deepEqual(c.adWarning.ads.map((a) => a.adId).sort(), ['1']);
});
