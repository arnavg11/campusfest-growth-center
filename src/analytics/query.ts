// A small, safe query engine over the snapshot so the AI analyst can answer questions no fixed report anticipates.
// Every table is already deduplicated and cut at the snapshot (no later outcome leaks into an earlier date).
import type { Task } from '../data/types'
import { IST_OFFSET_MS, msToISTDate } from '../data/parse'
import { addDays, UNATTRIBUTED, type Snapshot } from './engine'

type Row = Record<string, string | number | boolean | null>

export const TABLE_DOCS: Record<string, { description: string; date_field: string; fields: string[]; caveat?: string }> = {
  people: { description: 'Identified people (all person types; filter person_type=external for goal metrics), first seen at or before the snapshot.', date_field: 'first_seen_at', fields: ['person_id', 'person_name', 'person_type', 'first_seen_at', 'first_touch_source', 'first_campaign_id', 'first_campaign_name', 'registered', 'visited'] },
  interactions: { description: 'Identified engagement actions by external people (page_visit, brochure_download, registration_start, event_question_submitted, nurture_email_sent/opened/clicked, opted_out).', date_field: 'occurred_at', fields: ['interaction_id', 'person_id', 'person_name', 'campaign_id', 'campaign_name', 'event_type', 'occurred_at'] },
  registrations: { description: 'Registrations by external people created at or before the snapshot, with the latest status at the snapshot.', date_field: 'registered_at', fields: ['registration_id', 'person_id', 'person_name', 'campaign_id', 'campaign_name', 'registered_at', 'current_status', 'visited', 'days_first_seen_to_registration'] },
  registration_history: { description: 'Every status version (interested/confirmed/cancelled/waitlisted) effective at or before the snapshot, external people only.', date_field: 'effective_at', fields: ['history_id', 'registration_id', 'person_id', 'campaign_id', 'campaign_name', 'status', 'effective_at'] },
  checkins: { description: 'All admission observations at or before the snapshot (any person type, any result). Only result=admitted AND verification=verified AND person_type=external counts as a visitor.', date_field: 'occurred_at', fields: ['event_id', 'person_id', 'person_type', 'campaign_id', 'campaign_name', 'registration_id', 'occurred_at', 'result', 'verification', 'source', 'counts_as_visit'] },
  visitors: { description: 'One row per unique verified external visitor (deduplicated across scanner/manual and repeat admissions).', date_field: 'first_admission_at', fields: ['person_id', 'person_name', 'attributed_campaign_id', 'attributed_campaign_name', 'first_admission_at', 'admissions', 'sources', 'walk_in', 'registration_status'] },
  daily_marketing: { description: 'Daily campaign platform aggregates and net spend (INR) on or before the snapshot date.', date_field: 'activity_date', fields: ['activity_id', 'campaign_id', 'campaign_name', 'activity_date', 'impressions', 'clicks', 'reported_reach', 'landing_page_sessions', 'registration_starts', 'marketing_spend_inr', 'platform', 'owner_name', 'source'], caveat: 'Impressions/clicks/reach/sessions/form starts are anonymous event counts — not unique people. Summed reach is NOT unique reach.' },
  campaigns: { description: 'Campaign plans and management fields (status, planned budget, owner).', date_field: 'created_at', fields: ['campaign_id', 'campaign_name', 'channel', 'owner_name', 'status', 'planned_budget_inr', 'target_audience', 'objective', 'planned_start', 'planned_end', 'notes', 'source'] },
  targets: { description: 'Target/budget versions effective at or before the snapshot.', date_field: 'effective_at', fields: ['target_version', 'effective_at', 'identified_external_people_goal', 'registration_goal', 'unique_external_visitors_goal', 'marketing_budget_inr', 'source'] },
  tasks: { description: 'Team tasks / action items in the management tool.', date_field: 'due_date', fields: ['id', 'title', 'owner_name', 'campaign_name', 'due_date', 'status', 'priority', 'origin', 'overdue'] },
}

const istDate = (ms: number | null) => (ms ? msToISTDate(ms) : null)
const istHour = (ms: number) => new Date(ms + IST_OFFSET_MS).getUTCHours()

export function tableRows(s: Snapshot, table: string, tasks: Task[] = []): Row[] {
  const cname = (id: string | null | undefined) => (id ? s.campaignsById.get(id)?.campaign_name ?? (id === UNATTRIBUTED ? 'Unattributed' : id) : 'Unattributed')
  const pname = new Map(s.ds.people.map(p => [p.person_id, p.person_name]))
  const regPersons = new Set(s.regs.map(r => r.person_id))
  switch (table) {
    case 'people':
      return s.ds.people.filter(p => p.first_seen_at <= s.cutoff).map(p => ({
        person_id: p.person_id, person_name: p.person_name, person_type: p.person_type, first_seen_at: p.first_seen_at,
        first_touch_source: p.first_touch_source, first_campaign_id: p.first_campaign_id, first_campaign_name: cname(p.first_campaign_id),
        registered: regPersons.has(p.person_id), visited: s.visitors.has(p.person_id),
      }))
    case 'interactions':
      return s.interactions.map(i => ({ interaction_id: i.interaction_id, person_id: i.person_id, person_name: pname.get(i.person_id) ?? '', campaign_id: i.campaign_id, campaign_name: cname(i.campaign_id), event_type: i.event_type, occurred_at: i.occurred_at }))
    case 'registrations': {
      const seen = new Map(s.ds.people.map(p => [p.person_id, p.first_seen_at]))
      return s.regs.map(r => ({
        registration_id: r.registration_id, person_id: r.person_id, person_name: pname.get(r.person_id) ?? '',
        campaign_id: r.campaign_id, campaign_name: cname(r.campaign_id), registered_at: r.registered_at,
        current_status: s.latest.get(r.registration_id)?.status ?? 'interested', visited: s.visitors.has(r.person_id),
        days_first_seen_to_registration: Math.round((r.registered_at - (seen.get(r.person_id) ?? r.registered_at)) / 86400000),
      }))
    }
    case 'registration_history':
      return s.ds.history.filter(h => h.effective_at <= s.cutoff && s.ext.has(h.person_id)).map(h => ({ history_id: h.history_id, registration_id: h.registration_id, person_id: h.person_id, campaign_id: h.campaign_id, campaign_name: cname(h.campaign_id), status: h.status, effective_at: h.effective_at }))
    case 'checkins':
      return s.ds.checkins.filter(c => c.occurred_at <= s.cutoff).map(c => ({
        event_id: c.event_id, person_id: c.person_id, person_type: s.personType.get(c.person_id) ?? 'unknown', campaign_id: c.campaign_id,
        campaign_name: cname(c.campaign_id), registration_id: c.registration_id, occurred_at: c.occurred_at, result: c.result,
        verification: c.verification, source: c.source,
        counts_as_visit: c.result === 'admitted' && c.verification === 'verified' && s.ext.has(c.person_id),
      }))
    case 'visitors':
      return [...s.visitors].map(([pid, v]) => {
        const r = s.regByPerson.get(pid); const a = s.attributionOf(pid)
        return {
          person_id: pid, person_name: pname.get(pid) ?? '', attributed_campaign_id: a === UNATTRIBUTED ? null : a, attributed_campaign_name: cname(a),
          first_admission_at: v.first.occurred_at, admissions: v.admissions, sources: [...v.sources].sort().join('+'), walk_in: !r,
          registration_status: r ? s.latest.get(r.registration_id)?.status ?? 'interested' : 'none',
        }
      })
    case 'daily_marketing':
      return s.daily.map(d => ({ activity_id: d.activity_id, campaign_id: d.campaign_id, campaign_name: cname(d.campaign_id), activity_date: d.activity_date, impressions: d.impressions, clicks: d.clicks, reported_reach: d.reported_reach, landing_page_sessions: d.landing_page_sessions, registration_starts: d.registration_starts, marketing_spend_inr: d.marketing_spend_inr, platform: d.platform, owner_name: s.ownerName(d.owner_id), source: d.source }))
    case 'campaigns':
      return s.ds.campaigns.map(c => ({ campaign_id: c.campaign_id, campaign_name: c.campaign_name, channel: c.channel, owner_name: s.ownerName(c.owner_id), status: c.status, planned_budget_inr: c.planned_budget_inr, target_audience: c.target_audience, objective: c.objective, planned_start: istDate(c.planned_start_at), planned_end: istDate(c.planned_end_at), notes: c.notes, source: c.source, created_at: c.created_at }))
    case 'targets':
      return s.ds.targets.filter(t => t.effective_at <= s.cutoff).map(t => ({ ...t }))
    case 'tasks':
      return tasks.map(t => ({ id: t.id, title: t.title, owner_name: s.ownerName(t.owner_id), campaign_name: t.campaign_id ? cname(t.campaign_id) : null, due_date: t.due_date, status: t.status, priority: t.priority, origin: t.origin, overdue: t.status !== 'done' && t.due_date < s.date }))
    default:
      throw new Error(`Unknown table "${table}". Valid tables: ${Object.keys(TABLE_DOCS).join(', ')}`)
  }
}

export interface Filter { field: string; op: string; value?: string | number | boolean | null }
export interface QuerySpec { table: string; filters?: Filter[]; date_from?: string; date_to?: string; group_by?: string[]; metrics?: string[]; sort_by?: string; sort_dir?: 'asc' | 'desc'; limit?: number }

const DERIVED = ['date', 'week', 'month', 'hour', 'weekday']
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

function derive(row: Row, dateField: string): Row {
  const v = row[dateField]
  if (v === null || v === undefined) return row
  let date: string, hour: number | null = null
  if (typeof v === 'number') { date = msToISTDate(v); hour = istHour(v) } else date = String(v).slice(0, 10)
  const [y, m, d] = date.split('-').map(Number)
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay()
  const out: Row = { ...row, date, week: addDays(date, -((dow + 6) % 7)), month: date.slice(0, 7), hour, weekday: WEEKDAYS[dow] }
  if (typeof v === 'number') out[dateField] = new Date(v + IST_OFFSET_MS).toISOString().slice(0, 16).replace('T', ' ') + ' IST'
  return out
}

function cmp(a: unknown, b: unknown): number {
  if (typeof a === 'number' && typeof b === 'number') return a - b
  return String(a ?? '').localeCompare(String(b ?? ''))
}

function matches(row: Row, f: Filter): boolean {
  const v = row[f.field]
  const coerce = (x: unknown) => (typeof v === 'number' && x !== null && x !== '' && !isNaN(Number(x)) ? Number(x) : typeof v === 'boolean' ? String(x).toLowerCase() === 'true' : String(x ?? ''))
  const val = coerce(f.value)
  const sv = typeof v === 'string' ? v.toLowerCase() : v
  const sval = typeof val === 'string' ? val.toLowerCase() : val
  switch (f.op) {
    case 'eq': return sv === sval
    case 'neq': return sv !== sval
    case 'in': return String(f.value ?? '').split(',').map(x => x.trim().toLowerCase()).includes(String(v ?? '').toLowerCase())
    case 'not_in': return !String(f.value ?? '').split(',').map(x => x.trim().toLowerCase()).includes(String(v ?? '').toLowerCase())
    case 'gt': return cmp(v, val) > 0
    case 'gte': return cmp(v, val) >= 0
    case 'lt': return cmp(v, val) < 0
    case 'lte': return cmp(v, val) <= 0
    case 'contains': return String(v ?? '').toLowerCase().includes(String(f.value ?? '').toLowerCase())
    case 'is_null': return v === null || v === undefined || v === ''
    case 'not_null': return !(v === null || v === undefined || v === '')
    default: throw new Error(`Unknown filter op "${f.op}"`)
  }
}

export function runQuery(s: Snapshot, spec: QuerySpec, tasks: Task[] = []) {
  const doc = TABLE_DOCS[spec.table]
  if (!doc) throw new Error(`Unknown table "${spec.table}". Valid tables: ${Object.keys(TABLE_DOCS).join(', ')}`)
  const valid = new Set([...doc.fields, ...DERIVED])
  for (const f of spec.filters ?? []) if (!valid.has(f.field)) throw new Error(`Unknown field "${f.field}" for table ${spec.table}. Fields: ${[...valid].join(', ')}`)
  for (const g of spec.group_by ?? []) if (!valid.has(g)) throw new Error(`Unknown group_by field "${g}" for table ${spec.table}.`)
  let rows = tableRows(s, spec.table, tasks).map(r => derive(r, doc.date_field))
  if (spec.date_from) rows = rows.filter(r => r.date !== undefined && r.date !== null && String(r.date) >= spec.date_from!)
  if (spec.date_to) rows = rows.filter(r => r.date !== undefined && r.date !== null && String(r.date) <= spec.date_to!)
  for (const f of spec.filters ?? []) rows = rows.filter(r => matches(r, f))
  const metrics = spec.metrics?.length ? spec.metrics : spec.group_by?.length ? ['count'] : []
  const limit = Math.min(Math.max(spec.limit ?? 50, 1), 200)
  const base = { table: spec.table, snapshot: s.date, matched_rows: rows.length, caveat: doc.caveat }
  if (!metrics.length) {
    const sorted = spec.sort_by ? [...rows].sort((a, b) => cmp(a[spec.sort_by!], b[spec.sort_by!]) * (spec.sort_dir === 'desc' ? -1 : 1)) : rows
    return { ...base, rows: sorted.slice(0, limit), truncated: rows.length > limit }
  }
  for (const m of metrics) {
    const [fn, field] = m.split(':')
    if (!['count', 'count_distinct', 'sum', 'avg', 'min', 'max'].includes(fn)) throw new Error(`Unknown metric "${m}". Use count, count_distinct:<field>, sum:<field>, avg:<field>, min:<field>, max:<field>.`)
    if (fn !== 'count' && !valid.has(field)) throw new Error(`Unknown metric field "${field}" for table ${spec.table}.`)
  }
  const groups = new Map<string, { key: Row; rows: Row[] }>()
  for (const r of rows) {
    const key: Row = Object.fromEntries((spec.group_by ?? []).map(g => [g, r[g] ?? null]))
    const k = JSON.stringify(key)
    if (!groups.has(k)) groups.set(k, { key, rows: [] })
    groups.get(k)!.rows.push(r)
  }
  if (!groups.size && !(spec.group_by ?? []).length) groups.set('{}', { key: {}, rows: [] })
  let out = [...groups.values()].map(({ key, rows: rs }) => {
    const o: Row = { ...key }
    for (const m of metrics) {
      const [fn, field] = m.split(':')
      const nums = field ? rs.map(r => r[field]).filter(x => typeof x === 'number') as number[] : []
      if (fn === 'count') o.count = rs.length
      else if (fn === 'count_distinct') o[m] = new Set(rs.map(r => r[field])).size
      else if (fn === 'sum') o[m] = nums.reduce((a, b) => a + b, 0)
      else if (fn === 'avg') o[m] = nums.length ? +(nums.reduce((a, b) => a + b, 0) / nums.length).toFixed(4) : null
      else if (fn === 'min') o[m] = nums.length ? Math.min(...nums) : (rs.map(r => r[field]).sort(cmp)[0] ?? null)
      else if (fn === 'max') o[m] = nums.length ? Math.max(...nums) : (rs.map(r => r[field]).sort(cmp).at(-1) ?? null)
    }
    return o
  })
  const sortKey = spec.sort_by ?? (spec.group_by?.length === 1 && DERIVED.includes(spec.group_by[0]) ? spec.group_by[0] : metrics[0] === 'count' ? 'count' : metrics[0])
  const dir = spec.sort_dir ?? (spec.sort_by || !DERIVED.includes(spec.group_by?.[0] ?? '') ? 'desc' : 'asc')
  out = out.sort((a, b) => cmp(a[sortKey], b[sortKey]) * (dir === 'desc' ? -1 : 1))
  return { ...base, groups: out.length, rows: out.slice(0, limit), truncated: out.length > limit }
}
