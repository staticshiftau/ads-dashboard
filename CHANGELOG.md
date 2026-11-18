# Ads Dashboard — Changelog

All notable changes to the ads dashboard are documented here.
Format: date, what changed, why, what was affected.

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
