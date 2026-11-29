// Snapshot-aware analytics engine. Every number in the dashboard and every chatbot answer comes from here.
//
// Metric definitions (from the source field guide):
//  - Identified people: distinct EXTERNAL person_id with first_seen_at <= snapshot.
//  - Registrations: distinct EXTERNAL people with a registration created <= snapshot (any status).
//  - Active registrations: registrations whose latest status version at the snapshot is "confirmed".
//  - Unique visitors: distinct EXTERNAL people with >= 1 check-in that is result=admitted AND verification=verified, at or before the snapshot.
//    (multiple admission events per person count once; manual + scanner overlaps count once; denied/pending/unverified never count)
//  - Spend: sum of net posted daily ledger amounts (credits are negative) with activity_date <= snapshot date.
//  - Targets/budget: the latest target version effective at or before the snapshot.
//  - Duplicated stable IDs (import retries) are removed at import.
import type { Campaign, Checkin, DailyRow, Dataset, Interaction, Person, RegHistory, Registration, Settings, Target } from '../data/types'
import { IST_OFFSET_MS, msToISTDate } from '../data/parse'

export const DAY_MS = 86400000
export const UNATTRIBUTED = '__unattributed__'

export function cutoffOf(date: string): number {
  const [y, m, d] = date.split('-').map(Number)
  return Date.UTC(y, m - 1, d, 23, 59, 59, 999) - IST_OFFSET_MS
}
export function addDays(date: string, n: number): string {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d) + n * DAY_MS).toISOString().slice(0, 10)
}
export function daysBetween(a: string, b: string): number {
  const p = (s: string) => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d) }
  return Math.round((p(b) - p(a)) / DAY_MS)
}
const safeDiv = (a: number, b: number): number | null => (b ? a / b : null)

export interface Snapshot {
  ds: Dataset
  settings: Settings
  date: string
  cutoff: number
  phase: 'pre_campaign' | 'pre_event' | 'during_event' | 'post_event'
  eventStartDate: string
  eventEndDate: string
  daysToEvent: number
  target: Target | null
  campaignsById: Map<string, Campaign>
  ownerName: (id: string | null | undefined) => string
  personType: Map<string, string>
  ext: Set<string>
  identified: Person[]
  regs: Registration[] // external, created <= cutoff, one per registration_id
  regByPerson: Map<string, Registration>
  latest: Map<string, RegHistory> // registration_id -> latest status version at cutoff
  visitors: Map<string, { first: Checkin; admissions: number; sources: Set<string> }>
  interactions: Interaction[]
  daily: DailyRow[]
  excluded: { nonExternalAdmissions: number; deniedOrPendingEvents: number; nonExternalRegistrations: number; duplicateRowsRemoved: number }
  attributionOf: (personId: string) => string
}

const snapCache = new WeakMap<object, Map<string, Snapshot>>()

export function snapshot(ds: Dataset, settings: Settings, date = settings.snapshot_date): Snapshot {
  const key = `${date}|${settings.attribution}|${settings.show_rate_assumption}|${settings.walkin_share_assumption}`
  let m = snapCache.get(ds)
  if (!m) { m = new Map(); snapCache.set(ds, m) }
  const hit = m.get(key)
  if (hit && hit.settings === settings) return hit
  const s = buildSnapshot(ds, settings, date)
  m.set(key, s)
  return s
}

function buildSnapshot(ds: Dataset, settings: Settings, date: string): Snapshot {
  const cutoff = cutoffOf(date)
  const personType = new Map(ds.people.map(p => [p.person_id, p.person_type]))
  const ext = new Set(ds.people.filter(p => p.person_type === 'external').map(p => p.person_id))
  const identified = ds.people.filter(p => ext.has(p.person_id) && p.first_seen_at <= cutoff)
  const allRegs = ds.registrations.filter(r => r.registered_at <= cutoff)
  const regs = allRegs.filter(r => ext.has(r.person_id))
  const regByPerson = new Map<string, Registration>()
  for (const r of [...regs].sort((a, b) => a.registered_at - b.registered_at)) if (!regByPerson.has(r.person_id)) regByPerson.set(r.person_id, r)
  const regIds = new Set(regs.map(r => r.registration_id))
  const latest = new Map<string, RegHistory>()
  for (const h of ds.history) {
    if (h.effective_at > cutoff || !regIds.has(h.registration_id)) continue
    const cur = latest.get(h.registration_id)
    if (!cur || h.effective_at > cur.effective_at || (h.effective_at === cur.effective_at && h.history_id > cur.history_id)) latest.set(h.registration_id, h)
  }
  const visitors = new Map<string, { first: Checkin; admissions: number; sources: Set<string> }>()
  let nonExternalAdmissions = 0, deniedOrPendingEvents = 0
  for (const c of ds.checkins) {
    if (c.occurred_at > cutoff) continue
    const ok = c.result === 'admitted' && c.verification === 'verified'
    if (!ok) { deniedOrPendingEvents++; continue }
    if (!ext.has(c.person_id)) { nonExternalAdmissions++; continue }
    const v = visitors.get(c.person_id)
    if (!v) visitors.set(c.person_id, { first: c, admissions: 1, sources: new Set([c.source]) })
    else { v.admissions++; v.sources.add(c.source); if (c.occurred_at < v.first.occurred_at) v.first = c }
  }
  const campaignsById = new Map(ds.campaigns.map(c => [c.campaign_id, c]))
  const ownerMap = new Map(ds.owners.map(o => [o.owner_id, o.owner_name]))
  const firstCampaign = new Map(ds.people.map(p => [p.person_id, p.first_campaign_id]))
  const attributionOf = (pid: string): string => {
    if (settings.attribution === 'first_touch') return firstCampaign.get(pid) ?? UNATTRIBUTED
    const r = regByPerson.get(pid)
    if (r?.campaign_id) return r.campaign_id
    const v = visitors.get(pid)
    return v?.first.campaign_id ?? UNATTRIBUTED
  }
  const eventStartDate = msToISTDate(ds.event.event_starts_at)
  const eventEndDate = msToISTDate(ds.event.event_ends_at)
  const phase: Snapshot['phase'] =
    date < (ds.event.history_start || date) ? 'pre_campaign'
      : cutoff < ds.event.event_starts_at ? 'pre_event'
        : cutoff < ds.event.event_ends_at ? 'during_event' : 'post_event'
  const target = [...ds.targets].filter(t => t.effective_at <= cutoff).sort((a, b) => b.effective_at - a.effective_at)[0] ?? null
  return {
    ds, settings, date, cutoff, phase, eventStartDate, eventEndDate,
    daysToEvent: Math.max(0, daysBetween(date, eventStartDate)),
    target, campaignsById,
    ownerName: id => (id ? ownerMap.get(id) ?? id : '—'),
    personType, ext, identified, regs, regByPerson, latest, visitors,
    interactions: ds.interactions.filter(i => i.occurred_at <= cutoff && ext.has(i.person_id)),
    daily: ds.daily.filter(d => d.activity_date <= date),
    excluded: {
      nonExternalAdmissions, deniedOrPendingEvents,
      nonExternalRegistrations: allRegs.length - regs.length,
      duplicateRowsRemoved: ds.import_stats.reduce((a, s) => a + s.duplicate_ids_removed, 0),
    },
    attributionOf,
  }
}

// ---------- campaign metrics ----------
export interface CampaignMetrics {
  campaign_id: string
  campaign_name: string
  channel: string
  owner_id: string
  owner_name: string
  status: string
  planned_budget_inr: number | null
  spend: number
  impressions: number
  clicks: number
  reported_reach_sum: number
  landing_page_sessions: number
  registration_starts_anonymous: number
  identified: number
  engaged_people: number
  brochure_downloads: number
  questions: number
  emails_sent: number
  emails_opened: number
  emails_clicked: number
  opted_out: number
  registrations: number
  active_confirmed: number
  cancelled: number
  waitlisted: number
  interested_pending: number
  visitors: number
  ctr: number | null
  click_to_identified: number | null
  identified_to_registered: number | null
  registered_to_active: number | null
  show_rate: number | null // visitors / registrations
  optout_rate: number | null
  cost_per_identified: number | null
  cost_per_registration: number | null
  cost_per_visitor: number | null
  spend_share: number | null
  registrations_last7: number
  registrations_prev7: number
  spend_last7: number
  budget_used: number | null
}

export function campaignMetrics(s: Snapshot): CampaignMetrics[] {
  const ids = [...s.ds.campaigns.map(c => c.campaign_id)]
  const blank = () => ({ spend: 0, impressions: 0, clicks: 0, reach: 0, sessions: 0, starts: 0, spend7: 0 })
  const d = new Map(ids.map(i => [i, blank()]))
  const d7 = addDays(s.date, -6)
  for (const r of s.daily) {
    if (!d.has(r.campaign_id)) d.set(r.campaign_id, blank())
    const x = d.get(r.campaign_id)!
    x.spend += r.marketing_spend_inr; x.impressions += r.impressions; x.clicks += r.clicks; x.reach += r.reported_reach
    x.sessions += r.landing_page_sessions; x.starts += r.registration_starts
    if (r.activity_date >= d7) x.spend7 += r.marketing_spend_inr
  }
  const count = (arr: string[]) => { const m = new Map<string, number>(); for (const k of arr) m.set(k, (m.get(k) ?? 0) + 1); return m }
  const identified = count(s.identified.map(p => p.first_campaign_id ?? UNATTRIBUTED))
  const ia = new Map<string, Map<string, Set<string>>>() // campaign -> event_type -> persons
  for (const i of s.interactions) {
    const c = i.campaign_id ?? UNATTRIBUTED
    if (!ia.has(c)) ia.set(c, new Map())
    const m = ia.get(c)!; if (!m.has(i.event_type)) m.set(i.event_type, new Set()); m.get(i.event_type)!.add(i.person_id)
    if (!m.has('*')) m.set('*', new Set()); m.get('*')!.add(i.person_id)
  }
  const regAttr = (r: Registration) => (s.settings.attribution === 'first_touch' ? s.attributionOf(r.person_id) : r.campaign_id ?? UNATTRIBUTED)
  const regs = new Map<string, Set<string>>(); const st = new Map<string, Record<string, number>>()
  const r7 = new Map<string, number>(), rp7 = new Map<string, number>()
  const c7 = cutoffOf(addDays(s.date, -7)), c14 = cutoffOf(addDays(s.date, -14))
  for (const r of s.regs) {
    const c = regAttr(r)
    if (!regs.has(c)) regs.set(c, new Set()); regs.get(c)!.add(r.person_id)
    const status = s.latest.get(r.registration_id)?.status ?? 'interested'
    if (!st.has(c)) st.set(c, {}); const o = st.get(c)!; o[status] = (o[status] ?? 0) + 1
    if (r.registered_at > c7) r7.set(c, (r7.get(c) ?? 0) + 1)
    else if (r.registered_at > c14) rp7.set(c, (rp7.get(c) ?? 0) + 1)
  }
  const vis = count([...s.visitors.keys()].map(s.attributionOf))
  const totalSpend = s.daily.reduce((a, r) => a + r.marketing_spend_inr, 0)
  const allIds = [...new Set([...ids, ...d.keys(), ...regs.keys(), ...vis.keys(), ...identified.keys()])]
  return allIds.map(id => {
    const c = s.campaignsById.get(id)
    const x = d.get(id) ?? blank()
    const ev = (t: string) => ia.get(id)?.get(t)?.size ?? 0
    const ident = identified.get(id) ?? 0
    const regsN = regs.get(id)?.size ?? 0
    const o = st.get(id) ?? {}
    const v = vis.get(id) ?? 0
    return {
      campaign_id: id,
      campaign_name: c?.campaign_name ?? (id === UNATTRIBUTED ? 'Unattributed (walk-ins / no campaign)' : id),
      channel: c?.channel ?? '—', owner_id: c?.owner_id ?? '', owner_name: c ? s.ownerName(c.owner_id) : '—',
      status: c?.status ?? '—', planned_budget_inr: c?.planned_budget_inr ?? null,
      spend: x.spend, impressions: x.impressions, clicks: x.clicks, reported_reach_sum: x.reach,
      landing_page_sessions: x.sessions, registration_starts_anonymous: x.starts,
      identified: ident, engaged_people: ev('*'), brochure_downloads: ev('brochure_download'), questions: ev('event_question_submitted'),
      emails_sent: ev('nurture_email_sent'), emails_opened: ev('nurture_email_opened'), emails_clicked: ev('nurture_email_clicked'),
      opted_out: ev('opted_out'),
      registrations: regsN, active_confirmed: o.confirmed ?? 0, cancelled: o.cancelled ?? 0, waitlisted: o.waitlisted ?? 0,
      interested_pending: o.interested ?? 0, visitors: v,
      ctr: safeDiv(x.clicks, x.impressions), click_to_identified: safeDiv(ident, x.clicks),
      identified_to_registered: safeDiv(regsN, ident), registered_to_active: safeDiv(o.confirmed ?? 0, regsN),
      show_rate: s.phase === 'pre_event' || s.phase === 'pre_campaign' ? null : safeDiv(v, regsN),
      optout_rate: safeDiv(ev('opted_out'), ident),
      cost_per_identified: x.spend ? safeDiv(x.spend, ident) : null,
      cost_per_registration: x.spend ? safeDiv(x.spend, regsN) : null,
      cost_per_visitor: x.spend ? safeDiv(x.spend, v) : null,
      spend_share: safeDiv(x.spend, totalSpend),
      registrations_last7: r7.get(id) ?? 0, registrations_prev7: rp7.get(id) ?? 0, spend_last7: x.spend7,
      budget_used: c?.planned_budget_inr ? x.spend / c.planned_budget_inr : null,
    }
  }).filter(m => s.campaignsById.has(m.campaign_id) || m.registrations || m.visitors || m.identified || m.spend)
}

// ---------- overview ----------
export interface Overview {
  date: string
  phase: Snapshot['phase']
  days_to_event: number
  target_version: string | null
  identified: number
  identified_goal: number | null
  registrations: number
  registration_goal: number | null
  active_confirmed: number
  cancelled: number
  waitlisted: number
  interested_pending: number
  visitors: number
  visitors_goal: number | null
  visitors_from_registrants: number
  walkin_visitors: number
  visitors_by_day: Record<string, number>
  spend: number
  budget: number | null
  budget_remaining: number | null
  cost_per_registration: number | null
  cost_per_visitor: number | null
  show_rate: number | null
  confirmed_show_rate: number | null
  registrations_last14: number
  spend_last14: number
  projection: {
    method: string
    registrations: number
    visitors: number
    spend: number
    visitors_goal_gap: number | null
    registrations_goal_gap: number | null
    required_daily_registrations: number | null
    current_daily_registrations: number
    assumptions: string[]
  }
  data_notes: string[]
}

export function overview(s: Snapshot): Overview {
  const statuses: Record<string, number> = {}
  for (const r of s.regs) { const st = s.latest.get(r.registration_id)?.status ?? 'interested'; statuses[st] = (statuses[st] ?? 0) + 1 }
  const regPersons = new Set(s.regs.map(r => r.person_id))
  const visFromReg = [...s.visitors.keys()].filter(p => regPersons.has(p)).length
  const walkins = s.visitors.size - visFromReg
  const byDay: Record<string, number> = {}
  for (const v of s.visitors.values()) { const d = msToISTDate(v.first.occurred_at); byDay[d] = (byDay[d] ?? 0) + 1 }
  const spend = s.daily.reduce((a, r) => a + r.marketing_spend_inr, 0)
  const c14 = cutoffOf(addDays(s.date, -14))
  const regs14 = s.regs.filter(r => r.registered_at > c14).length
  const d14 = addDays(s.date, -13)
  const spend14 = s.daily.filter(r => r.activity_date >= d14).reduce((a, r) => a + r.marketing_spend_inr, 0)
  const confirmedPersons = s.regs.filter(r => s.latest.get(r.registration_id)?.status === 'confirmed').map(r => r.person_id)
  const confirmedVisited = confirmedPersons.filter(p => s.visitors.has(p)).length
  const pre = s.phase === 'pre_event' || s.phase === 'pre_campaign'
  const daysElapsed = Math.max(1, Math.min(14, daysBetween(s.ds.event.history_start || s.date, s.date) + 1))
  const runRate = regs14 / daysElapsed
  const spendRate = spend14 / daysElapsed
  const t = s.target
  let projection: Overview['projection']
  if (pre) {
    const projRegs = s.regs.length + runRate * s.daysToEvent
    const projVis = (projRegs * s.settings.show_rate_assumption) / (1 - s.settings.walkin_share_assumption)
    const projSpend = spend + spendRate * s.daysToEvent
    projection = {
      method: `Run-rate: last ${daysElapsed} days' average (${runRate.toFixed(1)} registrations/day, ₹${Math.round(spendRate)}/day) continued for ${s.daysToEvent} days to the event.`,
      registrations: Math.round(projRegs), visitors: Math.round(projVis), spend: Math.round(projSpend),
      visitors_goal_gap: t ? Math.round(projVis - t.unique_external_visitors_goal) : null,
      registrations_goal_gap: t ? Math.round(projRegs - t.registration_goal) : null,
      required_daily_registrations: t && s.daysToEvent > 0 ? Math.max(0, (t.registration_goal - s.regs.length) / s.daysToEvent) : null,
      current_daily_registrations: runRate,
      assumptions: [
        `Show rate (registrant → verified visitor) assumed ${(s.settings.show_rate_assumption * 100).toFixed(0)}% (editable in Data → Settings).`,
        `Walk-ins assumed ${(s.settings.walkin_share_assumption * 100).toFixed(0)}% of visitors.`,
        'Run-rate projections ignore late-registration surges and saturation; treat as a planning estimate, not a forecast.',
      ],
    }
  } else {
    projection = {
      method: s.phase === 'during_event' ? 'Event in progress: actuals so far; final numbers not yet known.' : 'Event complete: projections equal actuals.',
      registrations: s.regs.length, visitors: s.visitors.size, spend,
      visitors_goal_gap: t ? s.visitors.size - t.unique_external_visitors_goal : null,
      registrations_goal_gap: t ? s.regs.length - t.registration_goal : null,
      required_daily_registrations: null, current_daily_registrations: runRate, assumptions: [],
    }
  }
  const notes: string[] = [
    `${s.excluded.duplicateRowsRemoved} duplicated source rows (same stable ID from import retries) removed.`,
    `${s.excluded.deniedOrPendingEvents} denied/pending/unverified check-in events excluded from visitors; ${s.excluded.nonExternalAdmissions} admissions of internal/staff/test people excluded.`,
    `${s.excluded.nonExternalRegistrations} registrations by non-external people excluded from registration counts.`,
    'Impressions, clicks, reach and form starts are anonymous platform counts, not unique people; summed reach is not unique reach.',
    `Attribution: ${s.settings.attribution === 'first_touch' ? "person's first-touch campaign" : 'recorded registration source (walk-ins unattributed)'}. Attribution is a recorded source relationship, not proof of causal impact.`,
  ]
  return {
    date: s.date, phase: s.phase, days_to_event: s.daysToEvent, target_version: t?.target_version ?? null,
    identified: s.identified.length, identified_goal: t?.identified_external_people_goal ?? null,
    registrations: s.regs.length, registration_goal: t?.registration_goal ?? null,
    active_confirmed: statuses.confirmed ?? 0, cancelled: statuses.cancelled ?? 0, waitlisted: statuses.waitlisted ?? 0,
    interested_pending: statuses.interested ?? 0,
    visitors: s.visitors.size, visitors_goal: t?.unique_external_visitors_goal ?? null,
    visitors_from_registrants: visFromReg, walkin_visitors: walkins, visitors_by_day: byDay,
    spend, budget: t?.marketing_budget_inr ?? null, budget_remaining: t ? t.marketing_budget_inr - spend : null,
    cost_per_registration: safeDiv(spend, s.regs.length), cost_per_visitor: pre ? null : safeDiv(spend, s.visitors.size),
    show_rate: pre ? null : safeDiv(visFromReg, s.regs.length),
    confirmed_show_rate: pre ? null : safeDiv(confirmedVisited, confirmedPersons.length),
    registrations_last14: regs14, spend_last14: spend14, projection, data_notes: notes,
  }
}

// ---------- funnel ----------
export interface FunnelStage { key: string; label: string; value: number; kind: 'anonymous' | 'identified'; conv_from_prev: number | null; note?: string }

export function funnel(s: Snapshot, campaignId?: string): FunnelStage[] {
  const ms = campaignMetrics(s)
  const pick = campaignId ? ms.filter(m => m.campaign_id === campaignId) : ms
  const sum = (k: keyof CampaignMetrics) => pick.reduce((a, m) => a + ((m[k] as number) || 0), 0)
  const stages: Omit<FunnelStage, 'conv_from_prev'>[] = [
    { key: 'impressions', label: 'Impressions', value: sum('impressions'), kind: 'anonymous', note: 'platform events, not people' },
    { key: 'clicks', label: 'Clicks', value: sum('clicks'), kind: 'anonymous' },
    { key: 'sessions', label: 'Landing sessions', value: sum('landing_page_sessions'), kind: 'anonymous' },
    { key: 'identified', label: 'Identified people', value: sum('identified'), kind: 'identified', note: 'first-touch campaign' },
    { key: 'registered', label: 'Registered', value: sum('registrations'), kind: 'identified' },
    { key: 'active', label: 'Confirmed now', value: sum('active_confirmed'), kind: 'identified', note: 'latest status = confirmed' },
    { key: 'visitors', label: 'Verified visitors', value: sum('visitors'), kind: 'identified', note: campaignId ? undefined : 'includes walk-ins' },
  ]
  return stages.map((st, i) => ({ ...st, conv_from_prev: i === 0 ? null : safeDiv(st.value, stages[i - 1].value) }))
}

// ---------- time series ----------
export interface DayPoint {
  date: string
  spend: number; impressions: number; clicks: number; sessions: number; registration_starts: number
  new_identified: number; registrations: number; cancellations: number; new_visitors: number
  cum_spend: number; cum_registrations: number; cum_identified: number; cum_visitors: number
  registration_goal: number | null; visitors_goal: number | null; budget: number | null
}

export function dailySeries(s: Snapshot, campaignId?: string): DayPoint[] {
  const start = s.ds.event.history_start || s.ds.daily.map(d => d.activity_date).sort()[0]
  const end = s.date < (s.ds.event.history_end || s.date) ? s.date : s.ds.event.history_end || s.date
  const inC = (c: string | null | undefined) => !campaignId || c === campaignId
  const pts = new Map<string, DayPoint>()
  for (let d = start; d <= end; d = addDays(d, 1)) {
    const t = [...s.ds.targets].filter(x => x.effective_at <= cutoffOf(d)).sort((a, b) => b.effective_at - a.effective_at)[0]
    pts.set(d, {
      date: d, spend: 0, impressions: 0, clicks: 0, sessions: 0, registration_starts: 0, new_identified: 0, registrations: 0,
      cancellations: 0, new_visitors: 0, cum_spend: 0, cum_registrations: 0, cum_identified: 0, cum_visitors: 0,
      registration_goal: t?.registration_goal ?? null, visitors_goal: t?.unique_external_visitors_goal ?? null, budget: t?.marketing_budget_inr ?? null,
    })
  }
  const at = (ms: number) => pts.get(msToISTDate(ms))
  for (const r of s.daily) if (inC(r.campaign_id)) { const p = pts.get(r.activity_date); if (p) { p.spend += r.marketing_spend_inr; p.impressions += r.impressions; p.clicks += r.clicks; p.sessions += r.landing_page_sessions; p.registration_starts += r.registration_starts } }
  for (const p of s.identified) if (inC(p.first_campaign_id)) { const x = at(p.first_seen_at); if (x) x.new_identified++ }
  for (const r of s.regs) {
    const c = s.settings.attribution === 'first_touch' ? s.attributionOf(r.person_id) : r.campaign_id
    if (inC(c)) { const x = at(r.registered_at); if (x) x.registrations++ }
  }
  const regIds = new Set(s.regs.filter(r => inC(s.settings.attribution === 'first_touch' ? s.attributionOf(r.person_id) : r.campaign_id)).map(r => r.registration_id))
  for (const h of s.ds.history) if (h.status === 'cancelled' && h.effective_at <= s.cutoff && regIds.has(h.registration_id)) { const x = at(h.effective_at); if (x) x.cancellations++ }
  for (const [pid, v] of s.visitors) if (inC(s.attributionOf(pid))) { const x = at(v.first.occurred_at); if (x) x.new_visitors++ }
  let cs = 0, cr = 0, ci = 0, cv = 0
  return [...pts.values()].map(p => { cs += p.spend; cr += p.registrations; ci += p.new_identified; cv += p.new_visitors; return { ...p, cum_spend: cs, cum_registrations: cr, cum_identified: ci, cum_visitors: cv } })
}

export function weekly(points: DayPoint[]) {
  const out = new Map<string, Record<string, number | string>>()
  for (const p of points) {
    const [y, m, d] = p.date.split('-').map(Number)
    const dow = (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7 // Monday=0
    const wk = addDays(p.date, -dow)
    const o = out.get(wk) ?? { week_start: wk, spend: 0, impressions: 0, clicks: 0, sessions: 0, registration_starts: 0, new_identified: 0, registrations: 0, cancellations: 0, new_visitors: 0 }
    for (const k of ['spend', 'impressions', 'clicks', 'sessions', 'registration_starts', 'new_identified', 'registrations', 'cancellations', 'new_visitors'] as const) o[k] = (o[k] as number) + p[k]
    out.set(wk, o)
  }
  return [...out.values()]
}

/** Hour-by-hour verified admissions (all admission events, external only) for gate-capacity planning. */
export function admissionsByHour(s: Snapshot) {
  const m = new Map<string, number>()
  for (const c of s.ds.checkins) {
    if (c.occurred_at > s.cutoff || c.result !== 'admitted' || c.verification !== 'verified' || !s.ext.has(c.person_id)) continue
    const local = new Date(c.occurred_at + IST_OFFSET_MS)
    const k = `${local.toISOString().slice(0, 10)} ${String(local.getUTCHours()).padStart(2, '0')}:00`
    m.set(k, (m.get(k) ?? 0) + 1)
  }
  return [...m].sort().map(([hour, admissions]) => ({ hour, admissions }))
}
