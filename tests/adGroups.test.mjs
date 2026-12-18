import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  matchLeadsToAds,
  parseAdName,
  rollUpAds,
  needsReplacement,
  replacementSpendFloor,
  adsNeedingReplacement,
  DEFAULT_CPL_FOR_REPLACEMENT,
} from '../src/lib/adGroups.js';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/ad-groups.json', import.meta.url)));
const liveNames = JSON.parse(
  readFileSync(new URL('./fixtures/live-ad-names-2026-11-19.json', import.meta.url))
);

let nextId = 1;
function ad(over = {}) {
  return {
    adId: String(nextId++),
    adName: 'Hook | Whiteboard',
    campaignName: 'Campaign A',
    adSetName: 'Ad set 1',
    status: 'ACTIVE',
    totalSpend: 100,
    totalImpressions: 1000,
    totalClicks: 20,
    totalLinkClicks: 10,
    days: 1,
    dates: ['2026-11-01'],
    dailyData: [],
    cpl: 0,
    costPerLinkClick: 10,
    ...over,
  };
}
function lead(over = {}) {
  return {
    adName: 'Hook | Whiteboard',
    campaignName: 'Campaign A',
    adSetName: 'Ad set 1',
    qualified: false,
    meetingBooked: false,
    qualifiedMeeting: false,
    strategyCall: false,
    closed: false,
    ...over,
  };
}
const FIELDS = ['totalLeads', 'qualifiedLeads', 'meetings', 'qualifiedMeetings', 'strategyCalls', 'closed'];
function totals(rows, unmatched) {
  const t = Object.fromEntries(FIELDS.map((f) => [f, unmatched ? unmatched[f] : 0]));
  for (const r of rows) for (const f of FIELDS) t[f] += r[f];
  return t;
}
function leadTotals(leads) {
  return {
    totalLeads: leads.length,
    qualifiedLeads: leads.filter((l) => l.qualified).length,
    meetings: leads.filter((l) => l.meetingBooked).length,
    qualifiedMeetings: leads.filter((l) => l.qualifiedMeeting).length,
    strategyCalls: leads.filter((l) => l.strategyCall).length,
    closed: leads.filter((l) => l.closed).length,
  };
}

// ---------- Matching ----------

test('AC1a: campaign, ad set and ad name picks the right one of two same-named ads', () => {
  const a1 = ad({ adSetName: 'Ad set 1' });
  const a2 = ad({ adSetName: 'Ad set 2', totalSpend: 900 });
  const { ads, unmatched } = matchLeadsToAds([a1, a2], [lead({ adSetName: 'Ad set 1' })]);
  assert.equal(ads.find((a) => a.adId === a1.adId).totalLeads, 1);
  assert.equal(ads.find((a) => a.adId === a2.adId).totalLeads, 0);
  assert.equal(unmatched.totalLeads, 0);
});

test('AC1b: falls back to campaign and ad name when the ad set differs', () => {
  const a1 = ad({ adSetName: 'Renamed set' });
  const { ads } = matchLeadsToAds([a1], [lead({ adSetName: 'Old set' })]);
  assert.equal(ads[0].totalLeads, 1);
  assert.equal(ads[0].campaignName, 'Campaign A');
  assert.equal(ads[0].adSetName, 'Renamed set');
});

test('AC1: names are compared after trimming and collapsing spaces', () => {
  const a1 = ad({ adName: 'If you think thin margins  are fine | Whiteboard' });
  const { ads } = matchLeadsToAds([a1], [lead({ adName: ' If you think thin margins are fine | Whiteboard ' })]);
  assert.equal(ads[0].totalLeads, 1);
});

test('AC1c: a campaign renamed in Meta still matches by ad name, and shows the tracker campaign', () => {
  const a1 = ad({ campaignName: 'New name', adSetName: 'Set X' });
  const { ads, unmatched } = matchLeadsToAds(
    [a1],
    [lead({ campaignName: 'Old name', adSetName: 'Old set' }), lead({ campaignName: 'Old name', adSetName: 'Old set' })]
  );
  assert.equal(ads[0].totalLeads, 2);
  assert.equal(ads[0].campaignName, 'Old name');
  assert.equal(ads[0].adSetName, 'Old set');
  assert.equal(unmatched.totalLeads, 0);
});

test('AC1c: original ad absent, its copy in another live campaign present: lead is unmatched', () => {
  const other = ad({ adName: 'Something else | Gmail', campaignName: 'Campaign A' });
  const copy = ad({ campaignName: 'Campaign B' });
  const { ads, unmatched } = matchLeadsToAds([other, copy], [lead({ campaignName: 'Campaign A' })]);
  assert.equal(ads.find((a) => a.adId === copy.adId).totalLeads, 0);
  assert.equal(ads.find((a) => a.adId === copy.adId).campaignName, 'Campaign B');
  assert.equal(unmatched.totalLeads, 1);
});

test('AC6: an ad with leads from step b and step c keeps Meta names; step c leads go to unmatched', () => {
  const a1 = ad({ campaignName: 'New name' });
  const { ads, unmatched } = matchLeadsToAds(
    [a1],
    [lead({ campaignName: 'New name' }), lead({ campaignName: 'Old name' })]
  );
  assert.equal(ads[0].totalLeads, 1);
  assert.equal(ads[0].campaignName, 'New name');
  assert.equal(unmatched.totalLeads, 1);
  assert.equal(unmatched.rows[0].campaignName, 'Old name');
});

test('AC6: step c leads that disagree on the tracker campaign go to unmatched', () => {
  const a1 = ad({ campaignName: 'New name' });
  const { ads, unmatched } = matchLeadsToAds(
    [a1],
    [lead({ campaignName: 'Old one' }), lead({ campaignName: 'Old two' })]
  );
  assert.equal(ads[0].totalLeads, 0);
  assert.equal(ads[0].campaignName, 'New name');
  assert.equal(unmatched.totalLeads, 2);
});

test('AC2: one person enquiring on two different ads is a lead on each', () => {
  const a1 = ad({ adName: 'Ad one | Whiteboard' });
  const a2 = ad({ adName: 'Ad two | Gmail' });
  const { ads } = matchLeadsToAds(
    [a1, a2],
    [lead({ adName: 'Ad one | Whiteboard' }), lead({ adName: 'Ad two | Gmail' })]
  );
  assert.equal(ads[0].totalLeads, 1);
  assert.equal(ads[1].totalLeads, 1);
});

test('AC2: two same-named ads in one campaign and ad set: lead counted once, on the higher spend', () => {
  const low = ad({ totalSpend: 10 });
  const high = ad({ totalSpend: 500 });
  const { ads, unmatched } = matchLeadsToAds([low, high], [lead(), lead({ meetingBooked: true })]);
  const l = ads.find((a) => a.adId === low.adId);
  const h = ads.find((a) => a.adId === high.adId);
  assert.equal(h.totalLeads, 2);
  assert.equal(h.meetings, 1);
  assert.equal(l.totalLeads, 0);
  assert.equal(h.sharesNameWith, 1);
  assert.equal(l.sharesNameWith, 1);
  assert.equal(unmatched.totalLeads, 0);
});

test('AC2: a no-spend ad with a blank ad set loses to the delivering ad of the same name', () => {
  const fresh = ad({ adSetName: '', totalSpend: 0, totalImpressions: 0 });
  const delivering = ad({ adSetName: 'Ad set 1', totalSpend: 300 });
  const blankSetLead = lead({ adSetName: '' });
  const { ads } = matchLeadsToAds([fresh, delivering], [blankSetLead, lead()]);
  assert.equal(ads.find((a) => a.adId === delivering.adId).totalLeads, 2);
  assert.equal(ads.find((a) => a.adId === fresh.adId).totalLeads, 0);
});

test('AC3: blank ad name and unknown ad name land in unmatched, with their tracker names', () => {
  const { ads, unmatched } = matchLeadsToAds(
    [ad()],
    [lead({ adName: '', campaignName: '', adSetName: '' }), lead({ adName: 'Deleted ad', meetingBooked: true })]
  );
  assert.equal(ads[0].totalLeads, 0);
  assert.equal(unmatched.totalLeads, 2);
  assert.equal(unmatched.meetings, 1);
  assert.equal(unmatched.rows.length, 2);
  assert.ok(unmatched.rows.some((r) => r.adName === 'Deleted ad' && r.leads === 1 && r.meetings === 1));
});

test('Renamed ad: words added to the name in Meta still match, by campaign and its one-ad ad set', () => {
  // ExecLenz 4 Dec 2026: "AI user groups" became "AI user groups (Cam's own)" after 3 leads and a meeting.
  const renamed = ad({ adName: "AI user groups (Cam's own) | Lilac board", adSetName: 'Video 3' });
  const other = ad({ adName: 'Nobody can show the board | Green screen', adSetName: 'Script 2' });
  const { ads, unmatched } = matchLeadsToAds(
    [renamed, other],
    [
      lead({ adName: 'AI user groups | Lilac board', adSetName: 'Video 3' }),
      lead({ adName: 'AI user groups | Lilac board', adSetName: 'Video 3', meetingBooked: true, qualifiedMeeting: true }),
    ]
  );
  const r = ads.find((a) => a.adId === renamed.adId);
  assert.equal(r.totalLeads, 2);
  assert.equal(r.meetings, 1);
  assert.equal(r.qualifiedMeetings, 1);
  assert.equal(ads.find((a) => a.adId === other.adId).totalLeads, 0);
  assert.equal(unmatched.totalLeads, 0);
});

test('Renamed ad: no match when the ad set holds two ads, or the tracker name has words Meta lacks', () => {
  const a1 = ad({ adName: 'Hook one (v2) | Board', adSetName: 'Set X' });
  const a2 = ad({ adName: 'Hook two | Board', adSetName: 'Set X' });
  const solo = ad({ adName: 'Hook three | Board', adSetName: 'Set Y' });
  const { unmatched } = matchLeadsToAds(
    [a1, a2, solo],
    [lead({ adName: 'Hook one | Board', adSetName: 'Set X' }), lead({ adName: 'Hook four | Board', adSetName: 'Set Y' })]
  );
  assert.equal(unmatched.totalLeads, 2);
});

test('AC4: every ad keeps its fields and gains the pipeline ones; no ad is added or dropped', () => {
  const a1 = ad({ clientSlug: 'x', clientName: 'X', thumbnailUrl: 'https://img/t.jpg' });
  const { ads } = matchLeadsToAds([a1, ad({ adName: 'No leads | Gmail' })], [lead({ qualified: true })]);
  assert.equal(ads.length, 2);
  for (const k of ['adId', 'status', 'days', 'dates', 'dailyData', 'totalSpend', 'clientSlug', 'clientName', 'thumbnailUrl']) {
    assert.deepEqual(ads[0][k], a1[k], k);
  }
  for (const a of ads) {
    for (const k of [...FIELDS, 'cpl', 'costPerMeeting', 'costPerBookedMeeting', 'costPerQualifiedMeeting']) {
      assert.equal(typeof a[k], 'number', k);
    }
  }
});

test('AC24: two meeting costs, and the old field keeps its meaning', () => {
  const a1 = ad({ totalSpend: 400 });
  const leads = [
    lead({ meetingBooked: true, qualifiedMeeting: true }),
    lead({ meetingBooked: true, qualifiedMeeting: true }),
    lead({ meetingBooked: true }),
    lead({ meetingBooked: true }),
  ];
  const { ads } = matchLeadsToAds([a1], leads);
  assert.equal(ads[0].costPerBookedMeeting, 100);
  assert.equal(ads[0].costPerQualifiedMeeting, 200);
  assert.equal(ads[0].costPerMeeting, 200);
  assert.equal(ads[0].cpl, 100);
  const none = matchLeadsToAds([ad()], []).ads[0];
  assert.equal(none.costPerBookedMeeting, 0);
  assert.equal(none.costPerQualifiedMeeting, 0);
});

test('AC5: reconciliation on Nine live fixture, and the duplicated ad is counted once', () => {
  const { ads, unmatched } = matchLeadsToAds(fixture.ads, fixture.leads);
  assert.deepEqual(totals(ads, unmatched), leadTotals(fixture.leads));
  assert.equal(ads.length, fixture.ads.length);

  const name = '6/11/26 - If you think more revenue will fix your profit problem - STOP | Business journal';
  const copies = ads.filter((a) => a.adName === name);
  assert.equal(copies.length, 2);
  const trackerLeads = fixture.leads.filter((l) => l.adName === name).length;
  assert.ok(trackerLeads > 0);
  assert.equal(copies.reduce((s, a) => s + a.totalLeads, 0), trackerLeads);
  const inVideo = copies.find((a) => a.campaignName.includes('Video ads + winners'));
  assert.equal(inVideo.totalLeads, 0);
  assert.equal(inVideo.meetings, 0);
  assert.ok(inVideo.campaignName.includes('13/11/26'), 'keeps its own campaign');
});

test('AC8: each campaign keeps its own Meta spend', () => {
  const { ads } = matchLeadsToAds(fixture.ads, fixture.leads);
  const sum = (list) => {
    const m = {};
    for (const a of list) m[a.campaignName] = Math.round(((m[a.campaignName] || 0) + a.totalSpend) * 100) / 100;
    return m;
  };
  assert.deepEqual(sum(ads), sum(fixture.ads));
});

test('AC7: two clients sharing a campaign and ad name do not share leads when matched per client', () => {
  const a = ad({ clientSlug: 'a' });
  const b = ad({ clientSlug: 'b' });
  const leads = [lead({ clientSlug: 'a' }), lead({ clientSlug: 'a' }), lead({ clientSlug: 'b' })];
  const ra = matchLeadsToAds([a], leads.filter((l) => l.clientSlug === 'a'));
  const rb = matchLeadsToAds([b], leads.filter((l) => l.clientSlug === 'b'));
  assert.equal(ra.ads[0].totalLeads, 2);
  assert.equal(rb.ads[0].totalLeads, 1);
});

test('matchLeadsToAds copes with missing input', () => {
  assert.deepEqual(matchLeadsToAds(undefined, undefined).ads, []);
  assert.equal(matchLeadsToAds([], [lead()]).unmatched.totalLeads, 1);
});

// ---------- Ad names ----------

const sameCopy = (a, b) => parseAdName(a).copyKey === parseAdName(b).copyKey;
const sameFormat = (a, b) => parseAdName(a).formatKey === parseAdName(b).formatKey;
const GMAIL = '20/08/26 - Recover 200-500k profit (direct) | gmail';

test('AC12: a " – Copy" suffix does not split copy or format', () => {
  const copy = '20/08/26 - Recover 200-500k profit (direct) | gmail – Copy';
  assert.ok(sameCopy(GMAIL, copy));
  assert.ok(sameFormat(GMAIL, copy));
  assert.ok(sameFormat(GMAIL, '20/08/26 - Recover 200-500k profit (direct) | gmail - Copy 2'));
});

test('AC12: same copy in other formats', () => {
  const fridge = '15/09/26 - Recover 200-500k profit (direct) | note on fridge';
  const window_ = '15/09/26 - Recover 200-500k profit (direct) | window writing';
  assert.ok(sameCopy(GMAIL, fridge));
  assert.ok(sameCopy(GMAIL, window_));
  assert.ok(!sameFormat(GMAIL, fridge));
  assert.ok(!sameFormat(fridge, window_));
  assert.equal(parseAdName(fridge).formatText, 'note on fridge');
  assert.equal(parseAdName(fridge).copyText, 'Recover 200-500k profit (direct)');
});

test('AC12: brackets are ignored, "Agencies -" stays separate', () => {
  assert.ok(sameCopy(GMAIL, '10/11/26 - Recover 200-500k profit direct | boat islands video'));
  assert.ok(!sameCopy(GMAIL, '29/10/26 | Agencies - Recover 200-500k profit (direct) | window writing'));
  assert.equal(
    parseAdName('29/10/26 | Agencies - Recover 200-500k profit (direct) | window writing').formatText,
    'window writing'
  );
});

test('AC12: a missing date, a double space and hyphens do not split copy', () => {
  assert.ok(sameCopy('Proof stack | AI whiteboard', '1/09/26 - Proof stack | whiteboard'));
  assert.ok(!sameFormat('Proof stack | AI whiteboard', '1/09/26 - Proof stack | whiteboard'));
  assert.ok(
    sameCopy(
      '26/10/26 - If you think thin margins  are just part of growing | Whiteboard',
      '26/10/26 - If you think thin margins are just part of growing | Whiteboard'
    )
  );
  assert.ok(sameCopy('Book-a-call offer | Gmail', 'Book a call offer | Gmail'));
  assert.ok(sameCopy('20/08/2026 - Proof stack | whiteboard', 'Proof stack | whiteboard'));
  assert.ok(sameCopy('22/10/26 Cost & ROI of 50-100 ai projects | notebook', 'Cost & ROI of 50-100 ai projects | desk'));
});

test('AC12: curly and straight quotes match', () => {
  assert.ok(sameCopy('You’re just not keeping it | Blue', "You're just not keeping it | Blue"));
});

test('AC12: no "|" means the format is not set; "#n" is dropped', () => {
  const p = parseAdName('12/05/26 #5 Mastermind for female founders');
  assert.equal(p.copyText, 'Mastermind for female founders');
  assert.equal(p.formatText, 'Format not set');
  assert.equal(p.formatKey, '');
});

test('AC12: empty or missing names never throw', () => {
  for (const bad of ['', '   ', null, undefined, 42]) {
    const p = parseAdName(bad);
    assert.equal(typeof p.copyKey, 'string');
    assert.equal(typeof p.formatKey, 'string');
  }
  assert.equal(parseAdName('').copyText, 'Unnamed ad');
  assert.equal(parseAdName(null).copyText, 'Unnamed ad');
});

test('AC13: every live ad name parses to the saved keys', () => {
  const got = {};
  let count = 0;
  for (const [client, names] of Object.entries(liveNames.names)) {
    got[client] = names.map((n) => {
      count++;
      const p = parseAdName(n);
      return `${p.copyKey} || ${p.formatKey}`;
    });
  }
  assert.equal(count, 54);
  assert.deepEqual(got, liveNames.expected);
});

// ---------- Roll-up ----------

test('AC14: sums, and ratios worked out from the sums', () => {
  const a1 = ad({ adName: 'Hook | Whiteboard', campaignName: 'A', totalSpend: 100, dates: ['2026-11-01', '2026-11-02'] });
  const a2 = ad({ adName: '5/11/26 - Hook | Whiteboard – Copy', campaignName: 'B', totalSpend: 300, status: 'PAUSED', dates: ['2026-11-02', '2026-11-03'] });
  const a3 = ad({ adName: 'Hook | Fridge note', campaignName: 'B', totalSpend: 50, status: 'PAUSED' });
  const leads = [
    lead({ adName: a1.adName, campaignName: 'A', meetingBooked: true, qualifiedMeeting: true }),
    lead({ adName: a2.adName, campaignName: 'B', meetingBooked: true }),
    lead({ adName: a2.adName, campaignName: 'B' }),
    lead({ adName: a2.adName, campaignName: 'B' }),
  ];
  const { ads } = matchLeadsToAds([a1, a2, a3], leads);

  const byFormat = rollUpAds(ads, 'copyFormat');
  assert.equal(byFormat.length, 2);
  const wb = byFormat.find((g) => g.formatText === 'Whiteboard');
  assert.equal(wb.adCount, 2);
  assert.equal(wb.campaignCount, 2);
  assert.equal(wb.totalSpend, 400);
  assert.equal(wb.totalLeads, 4);
  assert.equal(wb.meetings, 2);
  assert.equal(wb.qualifiedMeetings, 1);
  assert.equal(wb.cpl, 100);
  assert.equal(wb.costPerBookedMeeting, 200);
  assert.equal(wb.costPerQualifiedMeeting, 400);
  assert.equal(wb.costPerLinkClick, 400 / 20);
  assert.equal(wb.days, 3, 'distinct dates, not a sum');
  assert.equal(wb.status, '1 active');
  assert.equal(wb.activeCount, 1);
  assert.equal(wb.ads.length, 2);

  const byCopy = rollUpAds(ads, 'copy');
  assert.equal(byCopy.length, 1);
  assert.equal(byCopy[0].adCount, 3);
  assert.equal(byCopy[0].formatCount, 2);
  assert.equal(byCopy[0].totalSpend, 450);
  assert.equal(byCopy[0].formats.length, 2);
  assert.equal(byCopy[0].copyText, 'Hook');

  const fridge = byFormat.find((g) => g.formatText === 'Fridge note');
  assert.equal(fridge.status, 'Paused');
  assert.equal(fridge.cpl, 0);
});

test('AC15: the label and picture come from the highest-spend ad', () => {
  const a1 = ad({ adName: 'Recover profit (direct) | gmail', totalSpend: 500, thumbnailUrl: 'big' });
  const a2 = ad({ adName: 'Recover profit direct | gmail', totalSpend: 20, thumbnailUrl: 'small' });
  const { ads } = matchLeadsToAds([a2, a1], []);
  const [g] = rollUpAds(ads, 'copyFormat');
  assert.equal(g.copyText, 'Recover profit (direct)');
  assert.equal(g.thumbnailUrl, 'big');
});

test('AC18: every level reconciles to the tracker on the Nine fixture', () => {
  const { ads, unmatched } = matchLeadsToAds(fixture.ads, fixture.leads);
  const want = leadTotals(fixture.leads);
  assert.deepEqual(totals(ads, unmatched), want);
  assert.deepEqual(totals(rollUpAds(ads, 'copyFormat'), unmatched), want);
  assert.deepEqual(totals(rollUpAds(ads, 'copy'), unmatched), want);
});

test('AC19 mechanism: "Recover 200-500k profit (direct)" rolls up four formats, Agencies apart', () => {
  const { ads } = matchLeadsToAds(fixture.ads, fixture.leads);
  const byCopy = rollUpAds(ads, 'copy');
  const g = byCopy.find((x) => x.copyKey === parseAdName(GMAIL).copyKey);
  assert.deepEqual(
    g.formats.map((f) => f.formatText.toLowerCase()).sort(),
    ['boat islands video', 'gmail', 'note on fridge', 'window writing']
  );
  assert.equal(g.campaignCount, 3);
  assert.equal(g.totalLeads, g.ads.reduce((s, a) => s + a.totalLeads, 0));
  assert.ok(byCopy.some((x) => x.copyText.startsWith('Agencies')));
});

test('rollUpAds copes with no ads', () => {
  assert.deepEqual(rollUpAds([], 'copy'), []);
  assert.deepEqual(rollUpAds(undefined, 'copyFormat'), []);
});

// ---------- Need Replacement ----------

const day = (date, spend) => ({ date, spend });

test('last lead date and spend since the last lead come out of the match', () => {
  const a1 = ad({
    totalSpend: 500,
    dailyData: [day('2026-11-01', 100), day('2026-11-02', 100), day('2026-11-03', 100), day('2026-11-04', 200)],
  });
  const noLeads = ad({ adName: 'Quiet | Gmail', totalSpend: 320, dailyData: [day('2026-11-01', 320)] });
  const { ads } = matchLeadsToAds(
    [a1, noLeads],
    [lead({ createdDate: '2026-11-01' }), lead({ createdDate: '2026-11-02' })]
  );
  assert.equal(ads[0].lastLeadDate, '2026-11-02');
  assert.equal(ads[0].spendSinceLastLead, 300, 'only days after the last lead');
  assert.equal(ads[1].lastLeadDate, null);
  assert.equal(ads[1].spendSinceLastLead, 320, 'no lead in the range: everything it spent');
});

test('needs replacement: active, and more than double the CPL target spent since its last lead', () => {
  const base = { status: 'ACTIVE', totalLeads: 0, spendSinceLastLead: 301 };
  assert.equal(needsReplacement(base, 150), true);
  assert.equal(needsReplacement({ ...base, spendSinceLastLead: 300 }, 150), false, 'exactly double is not more than double');
  assert.equal(needsReplacement({ ...base, spendSinceLastLead: 143.59 }, 150), false, 'has barely spent');
  assert.equal(needsReplacement({ ...base, status: 'PAUSED' }, 150), false, 'already switched off');
  assert.equal(needsReplacement({ ...base, status: 'ARCHIVED' }, 150), false);
  assert.equal(needsReplacement({ ...base, status: 'IN REVIEW' }, 150), false);
});

test('needs replacement: an ad WITH leads still qualifies once it has gone quiet (Karl, 2026-11-19)', () => {
  const hadLeads = { status: 'ACTIVE', totalLeads: 4, spendSinceLastLead: 450 };
  assert.equal(needsReplacement(hadLeads, 150), true);
  assert.equal(needsReplacement({ ...hadLeads, spendSinceLastLead: 120 }, 150), false, 'still producing');
});

test('needs replacement: with no CPL target the floor is double the $100 default (Karl, 2026-12-18)', () => {
  const ad0 = { status: 'ACTIVE', totalLeads: 0 };
  assert.equal(DEFAULT_CPL_FOR_REPLACEMENT, 100);
  for (const noTarget of [undefined, null, 0, '', NaN]) {
    assert.equal(replacementSpendFloor(noTarget), 200);
    assert.equal(needsReplacement({ ...ad0, spendSinceLastLead: 200.01 }, noTarget), true);
    assert.equal(needsReplacement({ ...ad0, spendSinceLastLead: 200 }, noTarget), false);
  }
  assert.equal(replacementSpendFloor(150), 300);
  assert.equal(replacementSpendFloor('120'), 240);
});

test('needs replacement falls back to total spend when the ad has no spend-since figure', () => {
  assert.equal(needsReplacement({ status: 'ACTIVE', totalLeads: 0, totalSpend: 400 }, 150), true);
});

test('adsNeedingReplacement works from full history: matches, filters and sorts by spend since the last lead', () => {
  const quiet = ad({
    adName: 'Quiet | Gmail',
    totalSpend: 900,
    dailyData: [{ date: '2026-09-01', spend: 500 }, { date: '2026-11-10', spend: 400 }],
  });
  const dead = ad({ adName: 'Dead | Gmail', totalSpend: 700, dailyData: [{ date: '2026-11-01', spend: 700 }] });
  const fine = ad({ adName: 'Fine | Gmail', totalSpend: 800, dailyData: [{ date: '2026-11-01', spend: 800 }] });
  const paused = ad({ adName: 'Off | Gmail', totalSpend: 5000, status: 'PAUSED' });
  const leads = [
    lead({ adName: 'Quiet | Gmail', createdDate: '2026-09-01' }),
    lead({ adName: 'Fine | Gmail', createdDate: '2026-11-18' }),
  ];
  const got = adsNeedingReplacement([quiet, dead, fine, paused], leads, 150);
  assert.deepEqual(got.map((a) => a.adName), ['Dead | Gmail', 'Quiet | Gmail']);
  assert.equal(got[1].spendSinceLastLead, 400);
  assert.equal(got[1].totalLeads, 1);
  assert.deepEqual(adsNeedingReplacement(undefined, undefined, 150), []);
});
