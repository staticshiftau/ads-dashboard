# Ads Dashboard — Changelog

All notable changes to the ads dashboard are documented here.
Format: date, what changed, why, what was affected.

---

## 2026-12-16 - Each ad inside an ad set shows its own costs

**What:** in the "By ad set" view, every nested ad shows cost per lead, per booked meeting and per qualified meeting ("-" when it has none).

**Why:** Karl, 16 Dec, on the live view: wants the cost per meeting for each ad inside the ad set too.

**Affected:** `verdict.js` (three cost fields on the nested ads), `CampaignVerdict.jsx`, one test. No count, verdict or warning changes.

---

## 2026-12-16 - Full ad names, the ad set on every ad, a by-ad-set view, Meta form leads only

**What:**
- Ad, ad set and campaign names wrap instead of being cut off, in every table and list.
- Every ad row shows its ad set (ad table in every mode, campaign table, verdict "Spend by ad", Generating Leads, Need Replacement, leads table, switch-off warnings). An ad that has not spent yet now shows its ad set too.
- Each campaign verdict has a "By ad set" view: status, budget now, spend, leads, booked and qualified meetings, cost per lead and per meeting, an Ads Manager link, and the ads nested under each ad set. Ad set spend comes from Meta's daily rows, so spend on archived ads still counts; leads and meetings are the sum of the ad set's ads.
- Meta's own lead figure is form leads only (`onsite_conversion.lead_grouped`, else `leadgen.other`), never plain `lead`.
- One new read-only Meta call per client: the ad set list (`fetchMetaAdSets`). It never throws; if it fails, the view says so and verdicts are unchanged.

**Why:** Karl, 15 Dec: deciding what to switch off on Nine, he could not tell ads apart. Names were clipped and the same script runs in two ad sets. He wants the numbers by ad set. Plain `lead` double-counts on Nine's older ads, which also fire a pixel Lead (Karl's ruling, 15 Dec).

**Affected:** the daily "Spend vs Form Leads (Meta)" chart on Nine moves: 93 Meta leads become 78 over the 90 days to 15 Dec. ExecLenz, Static Shift and Ange do not move. The health check now compares the tracker with Meta form leads. No verdict, warning or tracker count changes. Where an ad was renamed in Meta and the ad table shows it under the tracker's old ad set name, the verdict view shows Meta's current ad set.

---

## 2026-12-06 - An ad renamed in Meta keeps its leads

**What:**
- New matching step (d) in `matchLeadsToAds`: when a lead's ad name matches no Meta ad, it goes to the one ad in the same campaign and ad set, as long as that ad set holds exactly one ad and every word of the tracker's ad name is in the Meta name. Otherwise it stays unmatched, as before.

**Why:** Karl, 6 Dec: the ExecLenz video test showed 2 meetings on the campaign but only 1 across its ads. "03/12/26 AI user groups" was renamed in Meta to "AI user groups (Cam's own)" on 4 Dec, after its 3 leads and 1 qualified meeting were written to the tracker, so the ad showed 0 leads on $163 spend and was missing from Generating Leads.

**Affected:** `src/lib/adGroups.js`, two tests. Live ExecLenz video test now reads 1 / 3 / 2 leads and 0 / 1 / 1 qualified meetings, nothing unmatched. A rename that drops or changes words still lands in "Leads with no matching ad".

---

## 2026-11-20 - Meetings: a no-show or cancellation still counts for the ad, and the rules are on the page

**What:**
- A lead is a booked meeting when its `discovery` cell says Booked, No Show or Cancelled. Before this, only "Booked" counted, so a meeting vanished from every number once the call was lost.
- A no-show or cancelled call is left out when `pick_up` is exactly unqualified or fake, or when the call was booked 3 days or less ahead (`call_scheduled_for` minus `call_booked_date`). A lost call with no usable dates still counts.
- The "Meetings Booked" card says how many were held or are upcoming, no-shows and cancelled. A line under the cards says how far ahead the lost calls were booked, what was left out and why, and shows in yellow any `discovery` value the dashboard does not recognise.
- The leads table badge reads Meeting, No show or Cancelled, or a grey "not counted" badge.
- An "i" beside Meetings Booked, Qualified Meetings and the Meetings and Qual. Mtgs column headers opens the rules in plain words.
- In the verdict panel, "Spend by ad" counts each lead on one ad. Two ads in a campaign sharing a name used to both show the same leads and meetings, so the list could add up to more than the campaign. The lead goes to the ad in its ad set, else the bigger spender. An ad is still not flagged for switch-off while any ad with its name in the campaign has a meeting.
- New `src/lib/pipeline.js` (no imports) holds the rules, one pipeline summariser used by the server and both pages, and the on-screen wording. The pages no longer rebuild the pipeline numbers by hand.

**Why:** Karl, 19 and 20 Nov: a no-show or cancellation is often down to the call being booked too far out, which is not the ad's fault. Calls lost within 3 days of booking, or marked unqualified or fake, say more about the lead and are left out.

**Affected:** every meeting count, cost per meeting, campaign verdict, ad warning and stop warning. Last 30 days: no verdict changes on any client. Longer ranges rise (Nine 90 days 17 to 23, Ange 7 to 12, Static Shift 16 to 17, ExecLenz unchanged). The overview's Qualified filter means "has a meeting", so lost bookings now sit on its Qualified side. Four non-personal fields are added to what the browser receives.

---

## 2026-11-19 - pick_up: "No pickup yet" and FALSE mean not picked up

**What:**
- A lead counts as picked up only when `pick_up` holds a status other than blank, FALSE or "No pickup yet". Before this, any text counted, so FALSE and "No pickup yet" inflated the Picked Up count, the pick-up rate and the Picked Up badge.
- In the warnings, a booking on a lead the setter never reached is a landing page booking, not an SDR booking.

**Why:** Karl, 2026-11-19: FALSE meant "not picked up", and he renamed it "No pickup yet" on the ExecLenz tab. Settles the open FALSE question from the 16 Nov parity check.

**Affected:** `src/lib/leads.js` (`isPickedUp`), `src/lib/verdict.js` (LP v SDR split), tests. Qualified is unchanged ("No pickup yet" stays qualified).

---

## 2026-11-19 - Need Replacement: active ads that have gone quiet, judged on their whole run

**What:**
- An ad is listed under "Need Replacement" (and counted as "need attention" on the overview cards) only when it is ACTIVE and has spent more than double the cost-per-lead target since its last lead. With no target set, $50 is assumed. Paused ads and ads that have barely spent are left out. An ad with earlier leads is included once it goes quiet.
- The list reads each ad's last 12 months, not the date picker. It loads on its own after the page, only for clients with an active ad, and says so if the read fails.
- `matchLeadsToAds` returns `lastLeadDate` and `spendSinceLastLead` per ad. New `needsReplacement`, `replacementSpendFloor` and `adsNeedingReplacement` in `src/lib/adGroups.js`.
- Meta insights are filtered to the client's campaigns when the client has a campaign filter. A 12-month read of Ange's account used to time out, so "All" on her page failed.

**Why:** Karl, 19 Nov: the list was showing paused ads and ads with a few dollars of spend (9 on Nine, none needing action), and a short date range hid leads an ad had already produced.

**Affected:** client page Overview tab, overview cards, `src/lib/meta.js`. A 12-month read of Ange's account still takes about 25 seconds; it is skipped while she has no active ads.

---

## 2026-11-19 - Count each lead once, roll ads up by copy and format, ad pictures, two meeting costs

**What:**
- Leads are matched to Meta ads by campaign, ad set and ad name, then campaign and ad name, then ad name alone only when the campaign was renamed in Meta (`src/lib/adGroups.js`). A lead goes to one ad or to a visible "Leads with no matching ad" row, never to two. An ad keeps its own campaign and ad set.
- The per-ad table on a client page has a switch: Individual ads, By copy + format, By copy. Copy and format are read from the ad name (`date - hook | format`). Grouped rows add up across campaigns and open to show what is inside.
- Each ad shows a small picture that opens large. It rides on the existing Meta ads call, with a retry without pictures so statuses never depend on them.
- Both tables show Meetings, Qual. Mtgs, Cost/Mtg (per booked meeting) and Cost/Qual Mtg. **Cost/Mtg used to mean per qualified meeting.**
- The Meta ads call is filtered to the client's campaigns when the client has a campaign filter. Ange's account holds 6,506 ads and the call took 16 seconds unfiltered.
- `adPipelineStats` removed from `/api/leads` (nothing reads it).

**Why:** a copy of an ad in another campaign was being handed the original's leads and relabelled as its campaign. Over 90 days Nine's ad table showed 93 leads against 82 in the tracker, ExecLenz 32 against 26. Karl also wanted totals per copy and per format across campaigns.

**Affected:** per-ad lead and meeting counts fall to the true figures. Campaign spend moves where copies had been filed under the wrong campaign (ExecLenz direct campaign $3,063 to $2,919 over 90 days). 37 new tests (118 in total).

---

## 2026-11-19 - Health check token for n8n

**What:** `/api/health` also accepts `Authorization: Bearer {HEALTH_CHECK_TOKEN}` (`src/proxy.js`, `checkServiceToken` in `src/lib/auth.js`). The token opens that one route only, must be 32 characters or more, and fails closed if the env var is missing.

**Why:** the 16 Nov lockdown put `/api/health` behind the team password, so the nightly n8n "Static Shift - Dashboard Health Check" workflow failed with a 401 on 16, 17 and 18 Nov.

**Affected:** `src/proxy.js`, `src/lib/auth.js`, `tests/auth.test.mjs` (five new tests). New Vercel env var `HEALTH_CHECK_TOKEN`. n8n credential "Ads Dashboard Health Check Token" on workflow `CE6xpd0lPBgrPntS`.

---

## 2026-11-16 - Lock down the dashboard (password, private sheet reads, paused campaigns)

**What:**
- Team password on every page and `/api` route (`src/proxy.js`, `/login`, POST `/api/logout`). It fails closed: if `DASHBOARD_PASSWORD` is missing or under 12 characters, the site returns 503. Session cookie is signed and expires after 30 days.
- The browser only gets the lead fields the pages use (`BROWSER_LEAD_FIELDS` in `leads.js`). Phone, notes, sales analysis, call links and other form answers stay on the server.
- Leads, Settings and Notes are read through the service account (`src/lib/google.js`), not the public link endpoint.
- Campaigns Meta reports as PAUSED or ARCHIVED get no switch-off or stop warning and are not counted on the overview.
- Unreadable tracker rows are counted and shown on the client page. Notes show "Notes unavailable" on a failed read.

**Why:** the dashboard was public and returned every lead's contact details. Reading the tracker needed it shared "anyone with the link" (editor). Warnings kept firing on campaigns already paused.

**Found by the old-v-new parity check and fixed:** pick_up TRUE/FALSE are text, so the old meaning was kept. Nine's close column holds "No Show", so only TRUE counts as a close or strategy call. Ange "YYYY-MM-DD HH:MM AEST" timestamps were misparsed (the T in AEST). The ExecLenz tab is titled "Execlenz". Final parity: all four clients and all targets match.

**Affected:** every page and route. Spec and witness: `project-management/projects/active/ads-dashboard-next-actions/tracking.md`.

## 2026-04-13 — Fix HBL leads not appearing in dashboard

**What:** Fixed Date() regex in `leads.js` and `sheets.js` that failed to parse Google Sheets datetime values with time components.

**Root cause:** HBL's leads tracker tab has `created_time` as a `datetime` column type. Google's gviz API returns these as `Date(2026,3,3,17,42,0)`, but the regex only matched `Date(year,month,day)` — it broke on the extra `,hour,min,sec` before the closing paren. All HBL leads were silently dropped.

**Why it only affected HBL:** Other client tabs use `string` type (ISO format like `2026-02-17T00:00:00+0000`) or `date` type (no time component). HBL was the only tab with `datetime`.

**Fix:** Changed regex from `/Date\((\d+),(\d+),(\d+)\)/` to `/Date\((\d+),(\d+),(\d+)(?:,\d+)*\)/` — handles both date-only and datetime formats.

**Files changed:**
- `src/lib/leads.js` — date parsing in `fetchLeadsSheet()`
- `src/lib/sheets.js` — date parsing in `parseSheetResponse()`

**Also fixed:** n8n HBL workflows (Ads Performance 3-Day Tracker, Lead Drought Detector, Zero Leads Alert) had placeholder ad account IDs (`FB_AD_ACCOUNT_PLACEHOLDER`) — replaced with `act_1456930729494105`.

**Verified:** Regex tested against all 6 client tabs — no regressions. Static Shift (date type), Fusion/Eddie/Corbel/Stirling (string type) all unaffected.

---

## 2026-04-02 — Add Google Date object conversion to leads.js

**What:** Added `Date()` string conversion in `fetchLeadsSheet()` to handle Google's internal date representation.

**Note:** This commit introduced the regex that broke HBL (didn't account for time components). Fixed 2026-04-13.

---

## 2026-03-24 — Major dashboard refactor

**What:** Multiple updates to dashboard data flow, Meta API integration, and lead processing.

---

## 2026-03-20 — Add Homes by Lella to dashboard

**What:** Added HBL to `clients.js` config and `LEADS_SHEETS` array in `leads.js`.

---

## 2026-03-16 — Fix DD/MM/YYYY date parsing

**What:** Fixed leads tracker date parsing for DD/MM/YYYY formatted dates. Added 3-day time filter. Fixed duplicate column bug.

---

## 2026-03-09 — Connect all clients to Meta API

**What:** Connected Static Shift, Fusion, Eddie, Corbel, Stirling to Meta API for direct ad data. Updated leads sheet tabs.

---

## 2026-02-23 — Initial dashboard build

**What:** First version of the multi-client ads dashboard with Google Sheets data source, lead tracking, and pipeline funnel.
