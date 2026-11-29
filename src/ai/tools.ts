// Tools the AI analyst can call. Each executes locally against the live app state (same engine as the dashboard).
// Write actions never apply directly: they create a pending action the user must confirm in the chat.
import { campaignMetrics, dailySeries, overview, snapshot, UNATTRIBUTED, weekly } from '../analytics/engine'
import { alerts, diagnose, simulate } from '../analytics/rules'
import { runQuery, TABLE_DOCS, type QuerySpec } from '../analytics/query'
import { addPending, dismissPending, log, store, upsertCampaign, upsertTask } from '../data/store'
import type { Settings } from '../data/types'
import { calculate } from './calc'

type Json = Record<string, unknown>
const obj = (properties: Json, required: string[] = []) => ({ type: 'object', properties, required })
const S = (description: string, extra: Json = {}) => ({ type: 'string', description, ...extra })
const N = (description: string) => ({ type: 'number', description })
const snapParam = { snapshot_date: S('Optional YYYY-MM-DD (end of day IST). Defaults to the dashboard snapshot date. Use earlier dates to see what was known then.') }

export const declarations = [
  { name: 'get_overview', description: 'Headline KPIs at a snapshot: identified people, registrations (+ status mix), unique verified visitors, walk-ins, spend vs budget, goals from the active target version, cost per registration/visitor, show rates, run-rate projections with assumptions, alerts and data-quality notes.', parameters: obj({ ...snapParam }) },
  { name: 'get_campaign_metrics', description: 'Full funnel and cost metrics per campaign (spend, impressions, clicks, CTR, sessions, identified, engagement, opt-outs, registrations, status mix, visitors, conversion rates, cost per identified/registration/visitor, 7-day trend, planned budget) plus the rule-based verdict (scale/change/stop/watch). Includes an Unattributed row for walk-ins.', parameters: obj({ campaign_ids: { type: 'array', items: { type: 'string' }, description: 'Optional campaign IDs (e.g. C02). Omit for all.' }, attribution: S('Optional attribution model override.', { enum: ['registration_source', 'first_touch'] }), ...snapParam }) },
  { name: 'get_recommendations', description: 'Rule-based diagnosis for every campaign: verdict, unit cost vs blended, quality metric, opt-out rate, 7-day trend, biggest funnel bottleneck vs overall, reasons and suggested actions, plus global alerts. Thresholds come from Settings.', parameters: obj({ ...snapParam }) },
  { name: 'get_time_series', description: 'Daily or weekly series for one campaign or all: spend, impressions, clicks, sessions, registration_starts, new_identified, registrations, cancellations, new_visitors, and cumulative values with goal/budget lines.', parameters: obj({ granularity: S('day or week', { enum: ['day', 'week'] }), campaign_id: S('Optional campaign ID'), date_from: S('Optional YYYY-MM-DD'), date_to: S('Optional YYYY-MM-DD'), metrics: { type: 'array', items: { type: 'string' }, description: 'Optional subset of metric names to return.' }, ...snapParam }, ['granularity']) },
  { name: 'compare_snapshots', description: 'Compare headline KPIs and per-campaign registrations/spend/visitors between two dates to explain what changed and which campaigns drove it.', parameters: obj({ date_a: S('Earlier YYYY-MM-DD'), date_b: S('Later YYYY-MM-DD') }, ['date_a', 'date_b']) },
  {
    name: 'query_data', description: `Flexible aggregate or record lookup over deduplicated, snapshot-cut tables. Tables and fields: ${Object.entries(TABLE_DOCS).map(([t, d]) => `${t}(${d.fields.join(', ')})`).join('; ')}. Every table also has derived date, week (Monday start), month, hour, weekday from its main date. Metrics: count, count_distinct:<field>, sum:<field>, avg:<field>, min:<field>, max:<field>. Use group_by for breakdowns. Omit metrics and group_by to list raw rows.`,
    parameters: obj({
      table: S('Table name', { enum: Object.keys(TABLE_DOCS) }),
      filters: { type: 'array', items: obj({ field: S('Field name'), op: S('Operator', { enum: ['eq', 'neq', 'in', 'not_in', 'gt', 'gte', 'lt', 'lte', 'contains', 'is_null', 'not_null'] }), value: S('Value (comma-separated for in/not_in; numbers/booleans as text)') }, ['field', 'op']) },
      date_from: S('Optional YYYY-MM-DD on the table\'s main date'), date_to: S('Optional YYYY-MM-DD'),
      group_by: { type: 'array', items: { type: 'string' } }, metrics: { type: 'array', items: { type: 'string' } },
      sort_by: S('Optional field/metric to sort by'), sort_dir: S('asc or desc', { enum: ['asc', 'desc'] }), limit: N('Max rows (default 50, max 200)'),
      ...snapParam,
    }, ['table']),
  },
  { name: 'simulate_reallocation', description: 'What-if: move budget between campaigns and estimate the change in visitors using a diminishing-returns model (outcome ∝ spend^(1/(1+elasticity))). Returns per-campaign before/after and the model assumptions. This is a model estimate, not evidence.', parameters: obj({ moves: { type: 'array', items: obj({ from: S('Source campaign ID'), to: S('Destination campaign ID'), amount: N('INR to move') }, ['from', 'to', 'amount']) }, ...snapParam }, ['moves']) },
  { name: 'calculate', description: 'Exact arithmetic. Use for every computed number not returned directly by another tool (differences, ratios, percentages, per-unit costs). Supports + - * / ^ % ( ) min max round(x,d) abs sqrt pow ceil floor.', parameters: obj({ expression: S('e.g. (93000-25000)/340') }, ['expression']) },
  { name: 'get_data_coverage', description: 'What the data does and does not contain: tables, fields, metric definitions, caveats and known gaps. Call this before saying something cannot be answered, and when a question needs data that may not exist (demographics, revenue, satisfaction, sponsor data, causal impact...).', parameters: obj({}) },
  { name: 'list_tasks', description: 'Tasks/action items in the management tool with owner, campaign, due date, status, priority and overdue flag (overdue = not done and due before the snapshot date).', parameters: obj({ status: S('Optional', { enum: ['todo', 'in_progress', 'blocked', 'done'] }), owner_id: S('Optional owner ID'), campaign_id: S('Optional campaign ID'), overdue_only: { type: 'boolean', description: 'Only overdue tasks' } }) },
  { name: 'get_decision_log', description: 'Recent changes made in the app (campaign edits, budget/target changes, data edits, imports, task changes, confirmed AI actions) with timestamps.', parameters: obj({ limit: N('Default 20') }) },
  { name: 'propose_task', description: 'Propose a new task. It is NOT created until the user clicks Confirm in the chat. Use after a recommendation the user wants to act on.', parameters: obj({ title: S('Short imperative title'), description: S('Why + what, citing the data'), owner_id: S('Owner ID (e.g. T03)'), campaign_id: S('Optional campaign ID'), due_date: S('YYYY-MM-DD'), priority: S('Priority', { enum: ['high', 'medium', 'low'] }) }, ['title', 'description', 'owner_id', 'due_date', 'priority']) },
  { name: 'propose_task_update', description: 'Propose changing an existing task (status, owner, due date, priority). Requires user confirmation.', parameters: obj({ task_id: S('Task ID e.g. T-004'), status: S('New status', { enum: ['todo', 'in_progress', 'blocked', 'done'] }), owner_id: S('New owner ID'), due_date: S('New due date YYYY-MM-DD'), priority: S('New priority', { enum: ['high', 'medium', 'low'] }) }, ['task_id']) },
  { name: 'propose_campaign_update', description: 'Propose changing a campaign\'s management fields: status (active/scaling/changing/paused/stopped/planned), planned budget (INR), owner, or a note. Requires user confirmation.', parameters: obj({ campaign_id: S('Campaign ID'), status: S('New status', { enum: ['active', 'scaling', 'changing', 'paused', 'stopped', 'planned'] }), planned_budget_inr: N('New planned budget in INR'), owner_id: S('New owner ID'), note: S('Note to append') }, ['campaign_id']) },
  { name: 'propose_budget_reallocation', description: 'Propose moving planned budget from one campaign to another (updates planned budgets and logs the decision). Requires user confirmation. Run simulate_reallocation first and cite its estimate.', parameters: obj({ from: S('Source campaign ID'), to: S('Destination campaign ID'), amount: N('INR'), rationale: S('Data-backed reason') }, ['from', 'to', 'amount', 'rationale']) },
]

function ctx(snapshotDate?: string, override: Partial<Settings> = {}) {
  const st = store.get()
  if (!st.ds || !st.ws) throw new Error('Data not loaded yet')
  const settings = { ...st.ws.settings, ...override, ...(snapshotDate ? { snapshot_date: snapshotDate } : {}) }
  const dates = st.ds.daily.map(d => d.activity_date).sort()
  const minD = st.ds.event.history_start || dates[0]
  const maxD = st.ds.event.history_end || dates.at(-1)!
  if (snapshotDate && !/^\d{4}-\d{2}-\d{2}$/.test(snapshotDate)) throw new Error(`snapshot_date must be YYYY-MM-DD, got "${snapshotDate}"`)
  const note = snapshotDate && (snapshotDate < minD || snapshotDate > maxD) ? `Requested date ${snapshotDate} is outside the data coverage (${minD} to ${maxD}); numbers reflect only data up to that date.` : undefined
  return { st, s: snapshot(st.ds, settings), note }
}
const round = (x: unknown): unknown => {
  if (typeof x === 'number') return Number.isInteger(x) ? x : +x.toFixed(4)
  if (Array.isArray(x)) return x.map(round)
  if (x && typeof x === 'object') return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, round(v)]))
  return x
}
const ownerOk = (id: string) => store.get().ds!.owners.some(o => o.owner_id === id)
const campOk = (id: string) => store.get().ds!.campaigns.some(c => c.campaign_id === id)

export function executeTool(name: string, args: Json): Json {
  try { return round(run(name, args)) as Json } catch (e) { return { error: (e as Error).message } }
}

function run(name: string, a: Json): Json {
  const sd = a.snapshot_date as string | undefined
  switch (name) {
    case 'get_overview': { const { s, note } = ctx(sd); return { ...overview(s), alerts: alerts(s), note } }
    case 'get_campaign_metrics': {
      const { s, note } = ctx(sd, a.attribution ? { attribution: a.attribution as Settings['attribution'] } : {})
      const ids = a.campaign_ids as string[] | undefined
      const verdicts = Object.fromEntries(diagnose(s).map(d => [d.campaign_id, d.verdict]))
      const rows = campaignMetrics(s).filter(m => !ids?.length || ids.includes(m.campaign_id)).map(m => ({ ...m, campaign_id: m.campaign_id === UNATTRIBUTED ? 'UNATTRIBUTED' : m.campaign_id, verdict: verdicts[m.campaign_id] ?? null }))
      if (ids?.length && !rows.length) return { error: `No campaign matches ${ids.join(', ')}. Valid IDs: ${store.get().ds!.campaigns.map(c => `${c.campaign_id}=${c.campaign_name}`).join(', ')}` }
      return { snapshot: s.date, phase: s.phase, attribution: s.settings.attribution, campaigns: rows, note }
    }
    case 'get_recommendations': { const { s, note } = ctx(sd); return { snapshot: s.date, phase: s.phase, thresholds: { scale_ratio: s.settings.scale_ratio, stop_ratio: s.settings.stop_ratio, optout_stop_rate: s.settings.optout_stop_rate, min_volume: s.settings.min_volume }, diagnoses: diagnose(s), alerts: alerts(s), note } }
    case 'get_time_series': {
      const { s, note } = ctx(sd)
      if (a.campaign_id && !campOk(a.campaign_id as string)) return { error: `Unknown campaign ${a.campaign_id}` }
      let pts: Record<string, unknown>[] = dailySeries(s, a.campaign_id as string | undefined) as unknown as Record<string, unknown>[]
      if (a.date_from) pts = pts.filter(p => (p.date as string) >= (a.date_from as string))
      if (a.date_to) pts = pts.filter(p => (p.date as string) <= (a.date_to as string))
      if (a.granularity === 'week') pts = weekly(pts as never)
      const keep = a.metrics as string[] | undefined
      if (keep?.length) pts = pts.map(p => Object.fromEntries(Object.entries(p).filter(([k]) => k === 'date' || k === 'week_start' || keep.includes(k))))
      return { snapshot: s.date, campaign_id: a.campaign_id ?? 'all', granularity: a.granularity, points: pts, note }
    }
    case 'compare_snapshots': {
      const A = ctx(a.date_a as string).s, B = ctx(a.date_b as string).s
      const oa = overview(A), ob = overview(B)
      const keys = ['identified', 'registrations', 'active_confirmed', 'cancelled', 'waitlisted', 'visitors', 'spend'] as const
      const ma = Object.fromEntries(campaignMetrics(A).map(m => [m.campaign_id, m]))
      return {
        date_a: A.date, date_b: B.date,
        headline: Object.fromEntries(keys.map(k => [k, { a: oa[k], b: ob[k], change: (ob[k] as number) - (oa[k] as number) }])),
        target_a: oa.target_version, target_b: ob.target_version, budget_a: oa.budget, budget_b: ob.budget,
        campaigns: campaignMetrics(B).map(m => ({ campaign: m.campaign_name, registrations_added: m.registrations - (ma[m.campaign_id]?.registrations ?? 0), spend_added: m.spend - (ma[m.campaign_id]?.spend ?? 0), visitors_added: m.visitors - (ma[m.campaign_id]?.visitors ?? 0), cost_per_added_registration: m.registrations - (ma[m.campaign_id]?.registrations ?? 0) > 0 ? (m.spend - (ma[m.campaign_id]?.spend ?? 0)) / (m.registrations - (ma[m.campaign_id]?.registrations ?? 0)) : null })),
      }
    }
    case 'query_data': {
      const { s, note } = ctx(sd)
      return { ...runQuery(s, a as unknown as QuerySpec, store.get().ws!.tasks), note }
    }
    case 'simulate_reallocation': {
      const { s } = ctx(sd)
      for (const m of (a.moves as { from: string; to: string }[]) ?? []) if (!campOk(m.from) || !campOk(m.to)) return { error: `Unknown campaign in move ${m.from} → ${m.to}` }
      return { snapshot: s.date, ...simulate(s, a.moves as never) }
    }
    case 'calculate': return { expression: a.expression, result: calculate(String(a.expression)) }
    case 'get_data_coverage': {
      const st = store.get(); const ds = st.ds!
      return {
        source: ds.source_label, original_dataset: st.coreIsOriginal, event: { name: ds.event.event_name, coverage: `${ds.event.history_start} to ${ds.event.history_end}`, event_dates: `${new Date(ds.event.event_starts_at).toISOString()} to ${new Date(ds.event.event_ends_at).toISOString()} (UTC)` },
        row_counts: { people: ds.people.length, interactions: ds.interactions.length, registrations: ds.registrations.length, registration_history: ds.history.length, checkins: ds.checkins.length, daily_marketing: ds.daily.length, campaigns: ds.campaigns.length, target_versions: ds.targets.length, tasks: st.ws!.tasks.length },
        dedup: ds.import_stats,
        tables: TABLE_DOCS,
        definitions: {
          identified_people: 'distinct external person_id first seen at/before the snapshot',
          registrations: 'distinct external people with a registration created at/before the snapshot (any status)',
          active_registrations: 'latest status version at the snapshot = confirmed',
          unique_visitors: 'distinct external people with an admitted + verified check-in at/before the snapshot (repeat admissions, manual+scanner overlaps counted once)',
          walk_ins: 'verified visitors without a registration',
          spend: 'sum of net posted daily ledger amounts (vendor credits are negative), activity_date <= snapshot',
          budget_and_goals: 'latest target version effective at/before the snapshot',
          attribution: 'registration source campaign (default) or first-touch campaign; observational, not causal',
        },
        not_in_data: ['ticket price / revenue (event appears free)', 'demographics: age, gender, college, city, year of study', 'attendee satisfaction / NPS / feedback', 'venue capacity or gate-lane counts (only observed admissions per hour)', 'unique reach across days (reach is per-day platform reported)', 'cost of walk-ins or organic effort beyond posted ledger spend', 'causal incrementality (no holdout tests)', 'sponsor deals (separate dataset not loaded)', 'number of ambassadors / partner colleges / creators'],
        settings_assumptions: st.ws!.settings,
      }
    }
    case 'list_tasks': {
      const { s } = ctx()
      let t = store.get().ws!.tasks
      if (a.status) t = t.filter(x => x.status === a.status)
      if (a.owner_id) t = t.filter(x => x.owner_id === a.owner_id)
      if (a.campaign_id) t = t.filter(x => x.campaign_id === a.campaign_id)
      const rows = t.map(x => ({ ...x, owner_name: s.ownerName(x.owner_id), overdue: x.status !== 'done' && x.due_date < s.date, created_at: undefined, updated_at: undefined }))
      return { as_of: s.date, tasks: a.overdue_only ? rows.filter(r => r.overdue) : rows }
    }
    case 'get_decision_log': return { entries: store.get().ws!.decisions.slice(0, Number(a.limit ?? 20)).map(d => ({ ...d, at: new Date(d.at).toISOString() })) }
    case 'propose_task': {
      if (!ownerOk(a.owner_id as string)) return { error: `Unknown owner_id ${a.owner_id}. Owners: ${store.get().ds!.owners.map(o => `${o.owner_id}=${o.owner_name}`).join(', ')}` }
      if (a.campaign_id && !campOk(a.campaign_id as string)) return { error: `Unknown campaign_id ${a.campaign_id}` }
      const p = addPending({ kind: 'create_task', summary: `Create task: "${a.title}" → ${a.owner_id}, due ${a.due_date}, ${a.priority} priority`, payload: a })
      return { status: 'awaiting_user_confirmation', action_id: p.id, message: 'A confirmation card is shown in the chat. Tell the user to click Confirm to create it.' }
    }
    case 'propose_task_update': {
      const t = store.get().ws!.tasks.find(x => x.id === a.task_id)
      if (!t) return { error: `No task ${a.task_id}` }
      if (a.owner_id && !ownerOk(a.owner_id as string)) return { error: `Unknown owner_id ${a.owner_id}` }
      const ch = ['status', 'owner_id', 'due_date', 'priority'].filter(k => a[k] !== undefined).map(k => `${k} ${(t as never)[k]} → ${a[k]}`)
      const p = addPending({ kind: 'update_task', summary: `Update ${t.id} "${t.title}": ${ch.join(', ')}`, payload: a })
      return { status: 'awaiting_user_confirmation', action_id: p.id }
    }
    case 'propose_campaign_update': {
      const c = store.get().ds!.campaigns.find(x => x.campaign_id === a.campaign_id)
      if (!c) return { error: `Unknown campaign_id ${a.campaign_id}` }
      if (a.owner_id && !ownerOk(a.owner_id as string)) return { error: `Unknown owner_id ${a.owner_id}` }
      const ch = [a.status && `status ${c.status} → ${a.status}`, a.planned_budget_inr !== undefined && `planned budget ${c.planned_budget_inr ?? 'unset'} → ₹${a.planned_budget_inr}`, a.owner_id && `owner ${c.owner_id} → ${a.owner_id}`, a.note && `note: ${a.note}`].filter(Boolean)
      const p = addPending({ kind: 'update_campaign', summary: `Update ${c.campaign_name}: ${ch.join('; ')}`, payload: a })
      return { status: 'awaiting_user_confirmation', action_id: p.id }
    }
    case 'propose_budget_reallocation': {
      if (!campOk(a.from as string) || !campOk(a.to as string)) return { error: 'Unknown campaign ID' }
      const p = addPending({ kind: 'reallocate_budget', summary: `Move ₹${Number(a.amount).toLocaleString('en-IN')} of planned budget from ${a.from} to ${a.to}: ${a.rationale}`, payload: a })
      return { status: 'awaiting_user_confirmation', action_id: p.id }
    }
    default: return { error: `Unknown tool ${name}` }
  }
}

export function systemPrompt(): string {
  const st = store.get(); const ds = st.ds!; const set = st.ws!.settings
  const s = snapshot(ds, set)
  const camp = ds.campaigns.map(c => `${c.campaign_id}=${c.campaign_name} [${c.channel}, owner ${c.owner_id}, status ${c.status}${c.planned_budget_inr ? `, planned ₹${c.planned_budget_inr}` : ''}]`).join('; ')
  const owners = ds.owners.map(o => `${o.owner_id}=${o.owner_name}`).join(', ')
  return `You are the Growth Analyst & Copilot inside the CampusFest attendee-growth command center. The team uses you to understand performance, diagnose problems and decide what to scale, change or stop.

CONTEXT (live app state)
- Event: ${ds.event.event_name}, ${s.eventStartDate} to ${s.eventEndDate} (IST). Data covers ${ds.event.history_start} to ${ds.event.history_end}. Dataset: ${ds.source_label}${st.coreIsOriginal ? '' : ' (user-imported)'}.
- Dashboard snapshot ("today" for analysis and task due dates): ${set.snapshot_date} end of day IST. Phase: ${s.phase}${s.phase === 'pre_event' ? `, ${s.daysToEvent} days to event` : ''}.
- Campaigns: ${camp}.
- Owners: ${owners}.
- Settings/thresholds: attribution=${set.attribution}; scale if unit cost <= ${set.scale_ratio}x blended; stop if >= ${set.stop_ratio}x or opt-out >= ${(set.optout_stop_rate * 100).toFixed(0)}%; min ${set.min_volume} registrations to judge; pre-event show-rate assumption ${(set.show_rate_assumption * 100).toFixed(0)}%; walk-in share assumption ${(set.walkin_share_assumption * 100).toFixed(0)}%; elasticity ${set.elasticity}.

RULES
1. Never state a number from memory. Every figure must come from a tool result in this conversation. Data can change at any time (users edit campaigns, spend, targets, tasks or import new files), so call tools again for each new question instead of reusing old numbers.
2. Use the calculate tool for any arithmetic you do yourself (differences, ratios, shares, per-unit costs). Show the formula briefly.
3. Use the exact metric definitions (get_data_coverage). Impressions/clicks/reach/sessions/form starts are anonymous counts, not people. Summed reach is not unique reach. Attribution is observational, not causal.
4. Separate EVIDENCE (what the data shows) from ASSUMPTIONS/ESTIMATES (projections, simulator outputs, judgement). Label them.
5. If the data cannot answer (field missing, outside coverage, too few records), say so plainly, explain what is missing, and suggest the closest answerable question or what data would be needed. Call get_data_coverage before concluding something is not in the data. Do not guess.
6. For recommendations: give a clear verdict, the 2–3 numbers that justify it, the main risk, and the next action. Prefer the rule-based diagnosis (get_recommendations) and say if you disagree with it and why.
7. To act, use propose_task / propose_task_update / propose_campaign_update / propose_budget_reallocation. These only create a confirmation card; nothing changes until the user clicks Confirm. Never claim an action was done unless a system note says the user confirmed it. Default due date = snapshot date + 7 days unless the user says otherwise; pick the campaign's owner when relevant.
8. Resolve follow-ups ("that campaign", "what about last week", "and for referrals?") from the conversation. If a request is ambiguous in a way that changes the answer, state your interpretation in one line and proceed.
9. Be concise: lead with the answer in 1–2 sentences, then bullets with supporting numbers. Format INR as ₹ with Indian digit grouping. Mention the snapshot date when it matters.`
}

/** Applies a confirmed pending action. Returns a human-readable result. */
export function applyPending(id: string): string {
  const st = store.get(); const p = st.pending.find(x => x.id === id)
  if (!p) return 'Action no longer available.'
  const a = p.payload as Record<string, any>
  let result = ''
  if (p.kind === 'create_task') {
    const t = upsertTask({ title: a.title, description: a.description ?? '', owner_id: a.owner_id, campaign_id: a.campaign_id || null, due_date: a.due_date, priority: a.priority ?? 'medium', status: 'todo', origin: 'ai_copilot' }, 'ai_copilot (user-confirmed)')
    result = `Created task ${t.id}: ${t.title}`
  } else if (p.kind === 'update_task') {
    const patch = Object.fromEntries(['status', 'owner_id', 'due_date', 'priority'].filter(k => a[k] !== undefined).map(k => [k, a[k]]))
    const t = st.ws!.tasks.find(x => x.id === a.task_id)!
    upsertTask({ ...t, ...patch }, 'ai_copilot (user-confirmed)')
    result = `Updated task ${t.id}`
  } else if (p.kind === 'update_campaign') {
    const c = st.ds!.campaigns.find(x => x.campaign_id === a.campaign_id)!
    upsertCampaign({ ...c, ...(a.status ? { status: a.status } : {}), ...(a.planned_budget_inr !== undefined ? { planned_budget_inr: Number(a.planned_budget_inr) } : {}), ...(a.owner_id ? { owner_id: a.owner_id, owner_name: st.ds!.owners.find(o => o.owner_id === a.owner_id)?.owner_name ?? a.owner_id } : {}), ...(a.note ? { notes: [c.notes, a.note].filter(Boolean).join('\n') } : {}) }, 'ai_copilot (user-confirmed)')
    result = `Updated campaign ${c.campaign_name}`
  } else if (p.kind === 'reallocate_budget') {
    const s = snapshot(st.ds!, st.ws!.settings)
    const ms = Object.fromEntries(campaignMetrics(s).map(m => [m.campaign_id, m]))
    const from = st.ds!.campaigns.find(x => x.campaign_id === a.from)!, to = st.ds!.campaigns.find(x => x.campaign_id === a.to)!
    const fb = from.planned_budget_inr ?? ms[from.campaign_id]?.spend ?? 0, tb = to.planned_budget_inr ?? ms[to.campaign_id]?.spend ?? 0
    const amt = Number(a.amount)
    upsertCampaign({ ...from, planned_budget_inr: Math.max(0, fb - amt) }, 'ai_copilot (user-confirmed)')
    upsertCampaign({ ...store.get().ds!.campaigns.find(x => x.campaign_id === a.to)!, planned_budget_inr: tb + amt }, 'ai_copilot (user-confirmed)')
    log('budget_reallocated', `Moved ₹${amt.toLocaleString('en-IN')} planned budget ${from.campaign_name} (₹${fb} → ₹${Math.max(0, fb - amt)}) → ${to.campaign_name} (₹${tb} → ₹${tb + amt}). Rationale: ${a.rationale}`, 'ai_copilot (user-confirmed)')
    result = `Reallocated ₹${amt.toLocaleString('en-IN')} from ${from.campaign_name} to ${to.campaign_name} (planned budgets now ₹${Math.max(0, fb - amt)} / ₹${tb + amt})`
  }
  dismissPending(id)
  return result
}

