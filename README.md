# CampusFest Growth Center: Bengaluru · Challenge A (Attendee Growth)

Submission for the IIT Kanpur × RISA Labs Growth APM assignment. It contains:

| Deliverable | Where |
|---|---|
| 3-slide plan (target model, five ranked bets, monitoring) | Claude Slides deck (export to PDF from Share › Export). Slide text is summarised in §3–§6 below |
| Working product: analytics dashboard + campaign/task manager + embedded AI analyst | This repository (`src/`, `api/chat.js`) |
| README: research, assumptions, calculations, data sources, framework, setup, tools, limitations | This file |
| Reproducible analysis behind the slide numbers | `analysis/` (Python/pandas) |

---

## 1. Decisions

### Challenge: A, maximize verified attendees
Both datasets were reviewed. The sponsor dataset itself notes that *partnership value is not proof of bank receipt*, so it can't measure cash collected, which is Challenge B's objective. The attendee dataset has a complete, deduplicable funnel (impressions → identified people → registrations with status history → verified gate admissions) and net posted spend per campaign. That supports a defensible quantitative model, so Challenge A gives the better answer.

### City: Bengaluru
* **Largest college market in India.** Bengaluru Urban is the #1 district by number of colleges in every recent AISHE round: 1,009 (2019-20), 1,058 (2020-21), 1,106 (2021-22), **1,148 (2023-24)**. Jaipur is a distant second (~740).
* **Estimated student pool ≈ 5 lakh.** 1,148 colleges × ~433 average enrolment per Karnataka college (AISHE) ≈ 4.97 lakh. This is an estimate: enrolment per college varies widely.
* **It suits the winning channels.** The 2025 data shows partnerships, referrals and communities convert best, and a dense college network makes those channels scale. The base plan needs ~3,900 registrations, under 1% of the student pool, so **audience size is not the binding constraint; gate throughput is** (§4.6).
* Paid social is cheap to buy in India (Instagram Reels CPM ≈ ₹45–140, upGrowth 2026). The 2025 data shows cheap impressions did not turn into people at the gate.

---

## 2. Data: rules applied and what 2025 looked like

Source: `data/Attendee_Dataset.xlsx` (sheets: Event, Targets, Campaigns, Daily Marketing, People, Interest and Engagement, Registrations, Registration History, Check-ins, plus the Read me). The rules below follow the dataset's own Read me and are implemented identically in Python (`analysis/`) and TypeScript (`src/analytics/engine.ts`). Tests assert that the two agree (§9).

| Rule | Implementation |
|---|---|
| Deduplicate on stable IDs | 26 duplicate rows removed: 2 in Daily Marketing (`activity_id`), 4 in Registration History (`history_id`), 20 in Check-ins (`event_id`). |
| Count external people only | Goal metrics use `person_type = external`. Staff, internal and test people are excluded. |
| Verified visit | `result = admitted` AND `verification = verified` AND external. Unique visitors = distinct `person_id`. 120 check-in events don't count (denied, pending, unverified or non-external). |
| Registration status | Latest Registration History version per `registration_id` effective at the snapshot (end of day IST). No later data leaks into a past snapshot. |
| Anonymous counts | Impressions, clicks, reach, sessions and form starts are platform events, not people. Summed reach ≠ unique reach. |
| Spend | Net posted spend (credits are negative). |
| Attribution | Default: the registration's recorded source campaign. Walk-ins are unattributed. Observational, not causal. First-touch is available as an option. |

### 2025 results (final snapshot, 20 Apr 2025)

| Metric | Actual | Revised goal (from 15 Mar) | Launch goal |
|---|---:|---:|---:|
| Identified external people | 3,625 | 3,600 | 3,200 |
| Registrants | 2,800 | 3,200 | 2,800 |
| **Unique verified visitors** | **2,050** (incl. 125 walk-ins) | 2,200 | 1,800 |
| Marketing spend | ₹2,74,000 | budget ₹3,00,000 | budget ₹2,40,000 |

* Cost per verified visitor: ₹133.7 overall. ₹142.3 counting only campaign-attributed visitors (₹2,74,000 ÷ 1,925), the "blended" figure the decision rules use.
* Show rate: 68.75% of registrants (1,925 ÷ 2,800). 77% of confirmed registrants (1,925 ÷ 2,500).
* Final status mix: confirmed 2,500, cancelled 183, **waitlisted 88 (none attended)**, interested 29.
* Gate load: peak 400 admissions in one hour (12 Apr, 18:00). Day 1 had 1,430 unique visitors; day 2 had 1,345, of whom 620 were first-time.

### By campaign (registration-source attribution)

| Campaign | Spend | Identified | Registered | Verified visitors | Show rate | Cost / visitor | Notes |
|---|---:|---:|---:|---:|---:|---:|---|
| C05 Student Referrals | ₹19,000 | 410 | 350 | 275 | 78.6% | **₹69** | cheapest |
| C06 Organic Search | ₹14,000 | 290 | 250 | 195 | 78.0% | ₹72 | |
| C04 College Partnerships | ₹31,000 | 500 | 450 | 385 | **85.6%** | ₹81 | best show rate |
| C07 Community Groups | ₹16,000 | 250 | 200 | 165 | 82.5% | ₹97 | |
| C01 Campus Ambassadors | ₹42,000 | 600 | 520 | 390 | 75.0% | ₹108 | |
| C02 Paid Social | ₹93,000 | 960 | 680 | 340 | **50.0%** | ₹274 | 117 opt-outs (12.2%) |
| C03 Creator Partners | ₹59,000 | 490 | 350 | 175 | **50.0%** | ₹337 | opt-outs 8.8% |
| Walk-ins (unattributed) | n/a | 125 | n/a | 125 | n/a | n/a | |

**Key insight (slide 3).** On 14 Mar, Paid Social's cost per *registration* was 0.99× the blended figure, so it looked average. Its cost per *verified visitor* ended at 1.9× blended, because half its registrants never came. Judging channels on cost per registration would have kept funding it. The plan therefore tracks show-up signals (confirmed share, reminder and QR-pass opens) per campaign from week 1.

---

## 3. Slide 1: "How high can you aim?" (target model)

**Base: ~3,400 verified visitors on ₹3.0L (₹88 per visitor). Stretch: ~4,450 on ₹3.75L (₹84 per visitor).** 2025 was 2,050 at ₹134.

| Funnel stage (unique external people) | 2025 | Base | Stretch |
|---|---:|---:|---:|
| Reach: impressions (not people) | 1.03M | 1.02M | 1.20M |
| Clicks | 32.1k | 39.5k | 47.3k |
| Newly identified people | 3,625 | 4,172 | 5,077 |
| Registered (incl. win-backs) | 2,800 | 3,915 | 4,824 |
| Show rate (registered → verified) | 68.8% | 81.6% | 84.8% |
| Walk-ins | 125 | 200 | 350 |
| **Unique verified visitors** | **2,050** | **3,394** | **4,443** |
| Spend · cost per registration | ₹2.74L · ₹98 | ₹3.0L · ₹77 | ₹3.75L · ₹78 |

**Audiences, in order of cost per visitor:** college groups via partner fests → friends of registrants → the 3,625 people identified in 2025 → online student communities → walk-in footfall.

**Bridge to base (+1,344):** re-mix budget by cost per visitor **+694** · win back 2025 contacts **+440** · show-up engine **+135** · walk-ins **+75**.
Stretch bridge (+2,393): +1,223 · +670 · +275 · +225.

---

## 4. The model: method, assumptions and calculations

Code: `analysis/model.py` (writes `analysis/model_out.json`). Run with `python3 analysis/model.py` (needs pandas and openpyxl).

### 4.1 Diminishing returns
Each channel's cost per visitor rises as it scales, with constant elasticity **E = 0.3**:

```
Spend_c(V) = CPV_c,2025 × V × (V / V_c,2025)^E        ⇔        V = V_0 × (S / S_0)^(1/(1+E))
```

Doubling a channel's visitors raises its cost per visitor by 2^0.3 − 1 ≈ **23%**. E is an assumption: one edition of data can't estimate it. 0.3 is a moderate choice. The simulator in the app lets you change it, and E = 0 means linear.

### 4.2 Allocation (greedy on marginal cost)
1. Reserve money for the new levers: win-back ₹15k (stretch ₹20k) and walk-in desks and signage ₹10k.
2. Fund floors: Paid Social ₹25k (retargeting only) and Creators ₹10k (pay per registration). These keep an awareness layer and a test cell running.
3. Add visitors in steps of 5 to whichever channel has the **lowest marginal cost**, until the budget runs out or the channel hits its cap.
   Caps as a multiple of 2025 visitors, reflecting the limits of college count, referral network and content capacity:

   | Channel | Base cap | Stretch cap |
   |---|---:|---:|
   | Ambassadors | 2.0× | 2.5× |
   | Paid Social | 2.0× | 3.0× |
   | Creators | 1.5× | 2.0× |
   | Partnerships | 2.5× | 3.0× |
   | Referrals | 2.5× | 3.0× |
   | Organic | 1.5× | 1.75× |
   | Community | 2.0× | 2.5× |

4. Work back up the funnel with each channel's 2025 rates: `registered = V / show_rate_c`, `identified = registered / reg_rate_c`.
5. Reach = Σ planned identified × the channel's 2025 impressions per identified person (and the same for clicks).

### 4.3 Show-up engine
Each channel's 2025 show rate gets **+4 pts (base)** or **+7 pts (stretch)**, capped at 92%. The levers: T−7 and T−1 reminders, a QR wallet pass, and auto-promoting the waitlist (88 waitlisted people in 2025, none attended).
The overall show rate rises from 68.8% to 81.6%. Most of that comes from **mix**: money moves to channels whose registrants already showed up 79–86% of the time. Only +135 visitors come from the uplift itself.

### 4.4 Win-back of 2025 contacts
* Base: 3,625 × **15%** re-register = 544, × (77% confirmed-show + 4 pts = 81%) = **440 visitors** for ₹15k (₹34 per visitor).
* Stretch: 22% → 798 registrations × 84% = **670**.
* The 15% rate is an assumption with no 2025 evidence. That is why bet 3 has medium confidence and a 10% holdout test.

### 4.5 Walk-ins
200 (base) or 350 (stretch), against 125 in 2025, from QR sign-up desks at the gates and flyers at nearby colleges, for ₹10k.

### 4.6 Allocation result (base, ₹3.0L)

| Channel | 2025 spend → base | 2025 visitors → base | Base cost / visitor |
|---|---:|---:|---:|
| College Partnerships | ₹31k → ₹95.5k | 385 → 958 | ₹100 |
| Student Referrals | ₹19k → ₹62.2k | 275 → 720 | ₹86 |
| Campus Ambassadors | ₹42k → ₹36.5k | 390 → 369 | ₹99 |
| Organic Search | ₹14k → ₹23.5k | 195 → 305 | ₹77 |
| Community Groups | ₹16k → ₹21.9k | 165 → 220 | ₹99 |
| Paid Social | ₹93k → ₹25k (floor) | 340 → 134 | ₹187 |
| Creator Partners | ₹59k → ₹10k (floor) | 175 → 48 | ₹207 |
| Win-back (new) | → ₹15k | → 440 | ₹34 |
| Walk-ins | → ₹10k | 125 → 200 | ₹50 |
| **Total** | **₹2.74L → ₹2.996L** | **2,050 → 3,394** | **₹88** |

The stretch plan (₹3.75L) uses the same method with higher caps, and the result is in `model_out.json`. Partnerships reach 1,210 visitors and referrals 898.

### 4.7 Capacity
Visitors are scaled by the 2025 day pattern:

| | Day 1 uniques | Day 2 uniques | Peak-hour admissions |
|---|---:|---:|---:|
| Base | 2,367 | 2,227 | ~660 |
| Stretch | 3,099 | 2,915 | ~870 |
| 2025 | 1,430 | 1,345 | 400 |

The dataset has no lane count or venue capacity, so the plan states a requirement: **~1.7× (base) or ~2.2× (stretch) the 2025 gate throughput**, from more scanning lanes and timed entry slots. Registrations are capped if the projected peak exceeds the lane plan (slide 3). Mood Indigo 2025 (IIT Bombay) cancelled its pre-registrations after crowds overwhelmed its gates. That is why crowd capacity is treated as a hard constraint, not an afterthought.

### 4.8 Per-bet contributions (slide 2)
To avoid double counting, the bridge separates the show-up uplift from the channel re-mix. A channel's re-mix contribution = `registered_base × 2025 show rate − 2025 visitors`:

| | Contribution |
|---|---:|
| Partnerships | +530 |
| Referrals | +410 |
| Organic | +95 |
| Community | +45 |
| Ambassadors | −40 |
| Paid Social | −216 |
| Creators | −130 |
| **Re-mix total** | **+694** |

Bet 3 = win-back +440 + show-up +135 = +575. Gross bets = 530 + 410 + 575 + 140 + 75 = **1,730**. Cuts = −386. **Net = +1,344.**

---

## 5. Slide 2: "Where will you place your bets?" (prioritization)

**Framework: confidence-weighted visitors** = incremental verified visitors × confidence.
* Confidence is **High 0.8** when the 2025 data shows the channel already converts at low cost.
* Confidence is **Medium 0.5–0.7** when the estimate rests on an assumption (win-back rate, content capacity, walk-in conversion).
* Ties are broken by ₹ per extra visitor, then days to the first signal.

Why not plain ROI? With a fixed budget, the cheapest-per-visitor idea (win-back, ₹34) is also the least proven. Weighting by confidence ranks the bets by how likely they are to deliver the target, and the test column limits the downside of the uncertain ones.

| # | Bet | +Visitors | Conf. | Score | Budget · team · timing | Test → KPI |
|---|---|---:|---|---:|---|---|
| 1 | **College Partnerships 2.0.** Group sign-ups via fest committees, quotas, shuttles | +530 | High | 424 | ₹95.5k (was ₹31k) · 2 leads · sign T−10 to T−5 wks | Pilot 10 colleges in wks 1–3 · registrations per college; show ≥85% (2025: 86%) |
| 2 | **Squad referral loop.** Bring 3 friends → fast-lane entry and merch; links and a leaderboard | +410 | High | 328 | ₹62k (was ₹19k) · PM + dev · live T−8 wks | A/B two reward tiers · k ≥ 0.25 scale, < 0.12 stop |
| 3 | **Win-back + show-up engine.** Re-invite 3,625 contacts; reminders, QR pass, waitlist auto-promotion | +575 | Med (0.5) | 288 | ₹15k · CRM owner · waves T−8 and T−4 wks | 10% holdout · re-registration ≥10% scale, <5% stop |
| 4 | **Organic + community.** Event search pages; student WhatsApp, Discord and Reddit groups | +140 | Med (0.7) | 98 | ₹45k (was ₹30k) · content lead · always-on | UTM per page and group · keep while unit cost ≤0.6× blended |
| 5 | **Walk-in capture.** QR desks at the gates; flyers at nearby colleges | +75 | Med (0.6) | 45 | ₹10k · ops team · event days | Day 1 walk-in registrations per hour with queue < 15 min |

* **Double down:** bets 1–3 deliver 88% of the gross uplift (+1,515 of +1,730), and each has a week-1 signal.
* **Deprioritize (−386 visitors):**
  * Paid Social → ₹25k, retargeting only (₹274 per visitor, 50% show rate, 12% opt-outs).
  * Creators → ₹10k, paid per registration (₹337 per visitor).
  * Ambassadors held roughly flat and moved to pay per verified visitor.
* **Reject:**
  * A celebrity headliner: large fixed cost, can't be attributed, and adds crowd risk.
  * Mass media and out-of-home ads: no per-visitor measurement.

---

## 6. Slide 3: "How will you know what's working?" (signals and thresholds)

| Critical variable · risk | Early signal (weeks 1–2) | Green: scale | Amber: change | Red: stop or cap |
|---|---|---|---|---|
| Channel unit cost · overspend | Weekly cost per confirmed registration per campaign, vs blended | ≤0.6× for 2 weeks → +20% budget | 0.6–1.6× → fix weakest funnel step | ≥1.6× or opt-outs ≥8% → cut to floor |
| Show-up quality | Confirmed share; reminder and QR-pass opens | ≥80% projected show → hold | 70–80% → extra reminder, promote waitlist | <70% → overbook by the gap |
| Referral loop | k = referred registrants ÷ registrants | ≥0.25 → raise reward tier | 0.12–0.25 → test a new reward | <0.12 → stop paid rewards |
| Win-back | % of 3,625 contacts re-registering in 14 days, vs holdout | ≥10% → second wave + SMS | 5–10% → new offer or segment | <5% → stop sends |
| Pace vs goal | Run-rate projection vs registrations per day needed | ≥100% → hold spend | 80–100% → pull bets forward | <80% at T−3 wks → release stretch ₹75k |
| Gate capacity | Projected peak-hour admissions vs lane plan (2025: 400/hr) | ≤85% → keep registrations open | 85–100% → timed entry slots | >100% → cap registrations, waitlist |

The first row is exactly the rule in the app's **Decisions** tab, and its defaults are scale ≤ 0.6×, stop ≥ 1.6×, opt-out stop ≥ 8%. All three are editable in Data & settings. The 0.6× default was chosen because at 0.8× five of the seven 2025 campaigns all read "scale", which doesn't discriminate. At 0.6× the three channels with the cheapest visitors scale (Referrals 0.49×, Organic 0.50×, Partnerships 0.57×), two get "change" (Community 0.68×, Ambassadors 0.76×), and two stop (Paid Social 1.92×, Creators 2.37×).

---

## 7. The product

A single-page app (Vite + React + TypeScript) with a serverless function for the AI analyst. It is deployable free on Vercel.

### 7.1 What it does

* **Snapshot control.** The header holds a date picker, a slider and presets (Mid-campaign 27 Feb, Event eve 11 Apr, Final 20 Apr). Every number recomputes as of end of day IST on the chosen date, with no future leakage. The phase banner says whether figures are projections or actuals.
* **Overview:**
  * KPI tiles against the target version in force, with run-rate projections whose assumptions are stated.
  * Alerts: budget overrun, pace vs goal, waitlist backlog, flagged campaigns.
  * Charts: registrations vs goal, spend vs budget, the funnel (anonymous vs identified stages kept separate), a campaign scoreboard, unit cost by campaign, and gate load per hour.
  * A "how these numbers are computed" panel.
* **Campaigns:**
  * A sortable table.
  * Per-campaign detail: diagnosis, funnel, trends and daily records.
  * Create, edit and delete for campaigns and daily marketing records; deleting is limited to campaigns created in the app.
  * Status, planned budget, owner and notes.
* **Decisions:**
  * Scale, change, stop and watch verdicts with editable thresholds.
  * A budget reallocation simulator that can apply the move to planned budgets and create a task in one click.
  * A decision and change log that records every edit, import and confirmed AI action.
* **Tasks.** A kanban board (to do, in progress, blocked, done) with drag and drop, owner and campaign filters, and overdue flags judged against the snapshot date.
* **Data & settings:**
  * Edit target and budget versions and assumptions (show rate, walk-in share, elasticity, thresholds, attribution model).
  * Import a replacement `.xlsx` or CSVs with the same schema. Everything is deduplicated and recomputed, and tasks are kept.
  * Export campaign metrics (CSV) and the workspace (JSON).
  * Reset, a storage status line, and a data dictionary.
* **Persistence.** Every change saves automatically: 400 ms debounce, to IndexedDB by default, or to Supabase if configured. It survives reloads.

### 7.2 The AI analyst (right-hand panel)
Gemini with **function calling**. The model never sees a static data dump: it calls **15 tools** that run in the browser against the live store, so its answers reflect any edit, import or snapshot change straight away.

| Tool | Purpose |
|---|---|
| `get_overview` | Headline KPIs, goals, projections, alerts and data notes at any snapshot |
| `get_campaign_metrics` | Full funnel and costs per campaign, plus its verdict (either attribution model) |
| `get_recommendations` | Rule-based diagnosis: verdict, bottleneck step, reasons, actions |
| `get_time_series` | Daily or weekly series with cumulative goal and budget lines |
| `compare_snapshots` | What changed between two dates and which campaigns drove it |
| `query_data` | Flexible filter, group-by and aggregate over 10 deduplicated, snapshot-cut tables |
| `simulate_reallocation` | What-if budget moves using the diminishing-returns model |
| `calculate` | Exact arithmetic through a safe parser (no `eval`) |
| `get_data_coverage` | What the data does and does not contain, including an explicit `not_in_data` list |
| `list_tasks` | Read tasks |
| `get_decision_log` | Read the change log |
| `propose_task` | Write action: creates a confirmation card only |
| `propose_task_update` | Write action: creates a confirmation card only |
| `propose_campaign_update` | Write action: creates a confirmation card only |
| `propose_budget_reallocation` | Write action: creates a confirmation card only |

How each requirement is met:

* **Grounded.**
  * The system prompt carries live context: the snapshot date, campaigns, owners, settings and the active targets.
  * It also sets 9 rules, including "never state a number from memory", "use `calculate` for arithmetic" and "separate evidence from assumptions".
  * The tools used for each answer are shown under it.
* **Follow-ups.** Each turn sends the full conversation history, and the model's own parts (including Gemini `thoughtSignature`s) are passed back verbatim. History persists in localStorage.
* **Analyze, diagnose, recommend.** Through the metrics, diagnosis, time-series, comparison and simulation tools.
* **Insight → task, with confirmation.** Write tools only create a pending card. Nothing changes until the user clicks **Confirm**. Afterwards a system note tells the model what was confirmed or cancelled, and the action appears in the decision log.
* **Says when data can't answer.** For example, "What share of our visitors were women?" leads to `get_data_coverage`, which reports that there are no demographic fields, and suggests the closest answerable question.
* **Transport.**
  * `api/chat.js` proxies Gemini `generateContent`, so the key stays server-side.
  * Model fallback chain: `gemini-2.5-flash` → `gemini-3.5-flash` → `gemini-2.5-flash-lite` on 404/429/5xx, or pin one model with `GEMINI_MODEL`.
  * With no server key, the chat settings (⚙) accept the user's own key. It is stored only in that browser, which then calls Gemini directly.

### 7.3 Architecture
```
api/chat.js                 Vercel serverless proxy → Gemini (function calling)
src/data/                   types, xlsx/CSV parsing + dedup, columnar codec, store (useSyncExternalStore), persistence (IndexedDB | Supabase)
src/analytics/engine.ts     snapshot cut, campaign metrics, overview, funnel, series, gate load
src/analytics/rules.ts      diagnose() verdicts, alerts(), simulate()
src/analytics/query.ts      query engine + data dictionary used by the AI
src/ai/                     tool declarations + executor, agent loop, safe calculator
src/components/             Overview, Campaigns, Decisions, Tasks, DataPanel, Chat
public/seed.json            pre-parsed dataset (built from data/Attendee_Dataset.xlsx)
analysis/                   pandas scripts that produced the slide numbers
tests/                      vitest: parity with pandas, verdicts, simulator, query, AI tools, agent loop
```

---

## 8. Setup

### Run locally
Needs Node 20 or later.

```bash
npm install
cp .env.example .env        # add GEMINI_API_KEY (free key: https://aistudio.google.com/apikey)
npm run dev                 # http://localhost:5173 — /api/chat is served by the Vite dev middleware
npm test                    # 16 tests
npm run build               # type-check + production build → dist/
```

### Deploy to Vercel (free tier)
1. Push this folder to a GitHub repo and import it in Vercel. `vercel.json` already sets framework Vite, output `dist`, and the `api/chat.js` function with a 30 s max duration. Alternatively, run `npx vercel` from the folder.
2. Add the environment variable **`GEMINI_API_KEY`**. `GEMINI_MODEL` is optional.
3. Deploy. Without a key the dashboard and task tool still work fully, and the chat asks the user for their own key.

### Optional: shared persistence with Supabase
By default each browser keeps its own state in IndexedDB. To share state across users and devices:

```sql
create table growth_center_state (
  id text primary key,
  data jsonb not null,
  updated_at timestamptz default now()
);
alter table growth_center_state enable row level security;
-- demo policy: anyone with the anon key can read/write (fine for a demo; add auth for real use)
create policy "demo read write" on growth_center_state for all to anon using (true) with check (true);
```

Then set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` in Vercel and redeploy. The app stores two rows: `workspace` (edits, tasks, settings, log) and `core` (only when a replacement dataset is imported).

### Replacing the data
* **In the app:** Data & settings › Replace data. Upload a workbook with the same sheets, or the CSV copies.
* **To change the bundled default:** replace `data/Attendee_Dataset.xlsx` and run `npm run seed`.

---

## 9. Verification

* **`npm test`, 16 tests, all passing:**
  * Engine numbers match the pandas analysis at 14 Mar and 20 Apr (registrations, visitors, spend, per-campaign cost per visitor).
  * Verdicts: Paid Social and Creators stop; Partnerships and Referrals scale.
  * Simulator maths and query engine.
  * Every AI tool against live data, including edits made mid-session (an added spend row flips the budget alert; a new target version changes the goals).
  * Write tools create nothing until confirmation, then apply and log.
  * The agent loop passes function results and thought signatures back correctly.
  * Tool schemas use only Gemini-supported keys.
  * The calculator handles precedence and rejects code.
* **Headless-browser run (Playwright + Chrome)** over every tab and the full chat flow with a mock model:
  1. Question → tool calls.
  2. Proposed task → Confirm → the task appears.
  3. The task persists after a reload.
  4. The confirmation note reaches the next turn.
  5. No console errors.

---

## 10. Tools used
* **Analysis:** Python 3, pandas, openpyxl.
* **App:** Vite 7, React 19, TypeScript, Recharts 3, read-excel-file, idb-keyval, @supabase/supabase-js (optional).
* **AI:** Google Gemini API (function calling), via a Vercel serverless function.
* **Testing:** Vitest, Playwright.
* **Deck:** Claude Slides.
* **Assistant:** Claude (Anthropic) helped with the analysis, the code and the drafting. All figures come from the scripts and tests in this repo.

---

## 11. Known limitations
* **Gemini has not been called live from the build environment** (outbound network was restricted). The agent loop was tested against a mock that returns Gemini's exact response format. If a model name is retired, set `GEMINI_MODEL`. Free-tier rate limits apply.
* **Model assumptions are not estimated from data:** elasticity 0.3, channel caps, the 15% (base) and 22% (stretch) win-back rates, the +4 and +7 pt show-up uplift, and walk-in volumes. Each is stated, editable in the app where it applies, and paired with a test and stop threshold in the plan.
* **Attribution is observational.** No holdouts existed in 2025, so channel differences may partly reflect audience differences. Bet 3 introduces a holdout.
* **Capacity is inferred** from observed admissions per hour. The data has no lane counts or venue capacity.
* The **student pool** (~5 lakh) is an estimate: colleges × the state average enrolment.
* **Persistence:** IndexedDB is per browser. The Supabase mode uses last-write-wins with no auth or locking (demo only).
* **Imports** must match the source schema, and parsing happens in the browser.
* A browser-held Gemini key sits in localStorage, so use a key you are willing to expose to that browser.
* The sponsor dataset is not used (Challenge A).

---

## 12. Sources
* AISHE 2023-24, Bengaluru Urban 1,148 colleges (highest district): https://www.freepressjournal.in/analysis/the-aishe-report-institutional-network-of-higher-education
* AISHE 2021-22, Bengaluru Urban 1,106 colleges, Jaipur 703: https://news.careers360.com/up-has-highest-number-of-colleges-in-country-followed-maharashtra-karnataka-aishe-report
* AISHE 2020-21, Bangalore Urban 1,058: https://www.deccanherald.com/india/bangalore-urban-district-tops-list-with-highest-number-of-colleges-1186213.html
* AISHE 2019-20, Bengaluru Urban 1,009: https://www.deccanherald.com/india/karnataka/karnataka-tops-in-access-to-higher-education-996158.html
* Instagram ads pricing in India 2026 (Reels CPM ₹45–140): https://upgrowth.in/instagram-ads-pricing-india-2026/
* Mood Indigo 2025 pre-registrations cancelled after crowd chaos: https://news.careers360.com/iit-bombay-cancels-mood-indigo-pre-registrations-stops-entry-outsiders-crowd-chaos-seedhe-maut-concert-sonu-nigam-vicky-kaushal
* CampusFest 2025 Attendee Dataset (provided with the assignment): `data/Attendee_Dataset.xlsx`
