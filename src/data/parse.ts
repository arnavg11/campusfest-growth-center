// Turns workbook sheets (or CSV files) into a typed Dataset.
// Shared by the seed build script (Node) and the in-app importer (browser).
import type {
  Campaign, Checkin, Dataset, DailyRow, EventInfo, ImportStats, Interaction, Owner, Person,
  RegHistory, Registration, Target,
} from './types'

export const IST_OFFSET_MS = 5.5 * 3600 * 1000
type Cell = string | number | boolean | Date | null | undefined
type Rows = Cell[][]

/** Sheet name in the workbook, plus the CSV file name used by the CSV copy of the source pack. */
export const TABLES: Record<string, { sheet: string; csv: string; required: string[] }> = {
  event: { sheet: 'Event', csv: 'event.csv', required: ['event_name', 'event_starts_at', 'event_ends_at'] },
  targets: { sheet: 'Targets', csv: 'targets.csv', required: ['effective_at', 'registration_goal', 'unique_external_visitors_goal', 'marketing_budget_inr'] },
  campaigns: { sheet: 'Campaigns', csv: 'campaigns.csv', required: ['campaign_id', 'campaign_name', 'channel'] },
  daily: { sheet: 'Daily Marketing', csv: 'campaign_daily.csv', required: ['activity_id', 'campaign_id', 'activity_date', 'marketing_spend_inr'] },
  people: { sheet: 'People', csv: 'people.csv', required: ['person_id', 'person_type', 'first_seen_at'] },
  interactions: { sheet: 'Interest and Engagement', csv: 'lead_interactions.csv', required: ['interaction_id', 'person_id', 'event_type', 'occurred_at'] },
  registrations: { sheet: 'Registrations', csv: 'registrations.csv', required: ['registration_id', 'person_id', 'registered_at'] },
  history: { sheet: 'Registration History', csv: 'registration_history.csv', required: ['history_id', 'registration_id', 'effective_at', 'status'] },
  checkins: { sheet: 'Check-ins', csv: 'checkins.csv', required: ['event_id', 'person_id', 'occurred_at', 'result', 'verification'] },
}

/** Converts a source timestamp (IST wall clock) into an absolute epoch-ms instant. */
export function toMs(v: Cell): number | null {
  if (v === null || v === undefined || v === '') return null
  if (v instanceof Date) return v.getTime() - IST_OFFSET_MS // spreadsheet readers return wall-clock as UTC
  if (typeof v === 'number') return Math.round((v - 25569) * 86400000) - IST_OFFSET_MS // Excel serial
  const s = String(v).trim()
  if (/[zZ]|[+-]\d{2}:?\d{2}$/.test(s)) { const t = Date.parse(s); return isNaN(t) ? null : t }
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/)
  if (!m) return null
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0)) - IST_OFFSET_MS
}

/** IST calendar date (YYYY-MM-DD) of a source date cell. */
export function toDateStr(v: Cell): string | null {
  if (v === null || v === undefined || v === '') return null
  if (v instanceof Date) return v.toISOString().slice(0, 10)
  if (typeof v === 'number') return new Date(Math.round((v - 25569) * 86400000)).toISOString().slice(0, 10)
  const s = String(v).trim()
  if (/^\d{4}-\d{2}-\d{2}/.test(s) && !/[zZ]|[+-]\d{2}:?\d{2}$/.test(s)) return s.slice(0, 10)
  const t = toMs(s)
  return t === null ? null : msToISTDate(t)
}

export function msToISTDate(ms: number): string {
  return new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 10)
}

const num = (v: Cell): number => {
  if (v === null || v === undefined || v === '') return 0
  const n = typeof v === 'number' ? v : Number(String(v).replace(/,/g, ''))
  return isFinite(n) ? n : 0
}
const str = (v: Cell): string => (v === null || v === undefined ? '' : String(v).trim())
const strOrNull = (v: Cell): string | null => { const s = str(v); return s === '' ? null : s }

function toObjects(rows: Rows, table: string): Record<string, Cell>[] {
  const nonEmpty = rows.filter(r => r && r.some(c => c !== null && c !== undefined && c !== ''))
  if (!nonEmpty.length) throw new Error(`Table "${table}" is empty.`)
  const header = nonEmpty[0].map(h => str(h))
  const missing = TABLES[table].required.filter(c => !header.includes(c))
  if (missing.length) throw new Error(`Table "${table}" is missing column(s): ${missing.join(', ')}`)
  return nonEmpty.slice(1).map(r => Object.fromEntries(header.map((h, i) => [h, r[i]])))
}

/** Keeps the first row for each stable ID (import retries repeat exact rows). */
function dedupe<T>(items: T[], key: (t: T) => string, table: string, stats: ImportStats[]): T[] {
  const seen = new Set<string>(); const out: T[] = []
  for (const it of items) { const k = key(it); if (!k || seen.has(k)) continue; seen.add(k); out.push(it) }
  stats.push({ table, rows_read: items.length, duplicate_ids_removed: items.length - out.length })
  return out
}

/** Minimal RFC-4180 CSV parser. */
export function parseCSV(text: string): Rows {
  const rows: Rows = []; let row: Cell[] = []; let cur = ''; let q = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++ } else q = false } else cur += c
    } else if (c === '"') q = true
    else if (c === ',') { row.push(cur); cur = '' }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++
      row.push(cur); rows.push(row); row = []; cur = ''
    } else cur += c
  }
  if (cur !== '' || row.length) { row.push(cur); rows.push(row) }
  return rows
}

/**
 * Builds a Dataset. `getRows(table)` must return the rows (header first) for a logical table name
 * (keys of TABLES) or null when absent.
 */
export function buildDataset(getRows: (table: string) => Rows | null, sourceLabel: string): Dataset {
  const stats: ImportStats[] = []
  const need = (t: string) => {
    const r = getRows(t)
    if (!r) throw new Error(`Missing sheet "${TABLES[t].sheet}" (or file ${TABLES[t].csv}).`)
    return toObjects(r, t)
  }

  const ev = need('event')[0]
  const event: EventInfo = {
    event_name: str(ev.event_name),
    history_start: toDateStr(ev.history_start) ?? '',
    history_end: toDateStr(ev.history_end) ?? '',
    event_starts_at: toMs(ev.event_starts_at) ?? 0,
    event_ends_at: toMs(ev.event_ends_at) ?? 0,
    timezone: str(ev.timezone) || 'Asia/Kolkata',
    currency: str(ev.currency) || 'INR',
  }

  const owners = new Map<string, string>()
  const addOwner = (id: Cell, name: Cell) => { const i = str(id); if (i && !owners.has(i)) owners.set(i, str(name) || i) }

  const campaigns: Campaign[] = dedupe(need('campaigns'), r => str(r.campaign_id), 'campaigns', stats).map(r => {
    addOwner(r.owner_id, r.owner_name)
    return {
      campaign_id: str(r.campaign_id), campaign_name: str(r.campaign_name), channel: str(r.channel),
      target_audience: str(r.target_audience), objective: str(r.objective),
      owner_id: str(r.owner_id), owner_name: str(r.owner_name),
      created_at: toMs(r.created_at), planned_start_at: toMs(r.planned_start_at), planned_end_at: toMs(r.planned_end_at),
      status: 'active', planned_budget_inr: null, notes: '', source: 'dataset',
    }
  })

  const daily: DailyRow[] = dedupe(need('daily'), r => str(r.activity_id), 'daily_marketing', stats).map(r => {
    addOwner(r.owner_id, r.owner_name)
    return {
      activity_id: str(r.activity_id), campaign_id: str(r.campaign_id), activity_date: toDateStr(r.activity_date) ?? '',
      impressions: num(r.impressions), clicks: num(r.clicks), reported_reach: num(r.reported_reach),
      landing_page_sessions: num(r.landing_page_sessions), registration_starts: num(r.registration_starts),
      marketing_spend_inr: num(r.marketing_spend_inr), platform: str(r.platform), owner_id: str(r.owner_id), source: 'dataset',
    }
  })

  const people: Person[] = dedupe(need('people'), r => str(r.person_id), 'people', stats).map(r => {
    addOwner(r.owner_id, r.owner_name)
    return {
      person_id: str(r.person_id), person_name: str(r.person_name), person_type: str(r.person_type).toLowerCase(),
      first_seen_at: toMs(r.first_seen_at) ?? 0, first_touch_source: str(r.first_touch_source),
      first_campaign_id: strOrNull(r.first_campaign_id), owner_id: strOrNull(r.owner_id),
    }
  })

  const interactions: Interaction[] = dedupe(need('interactions'), r => str(r.interaction_id), 'interactions', stats).map(r => ({
    interaction_id: str(r.interaction_id), person_id: str(r.person_id), campaign_id: strOrNull(r.campaign_id),
    occurred_at: toMs(r.occurred_at) ?? 0, event_type: str(r.event_type),
  }))

  const registrations: Registration[] = dedupe(need('registrations'), r => str(r.registration_id), 'registrations', stats).map(r => ({
    registration_id: str(r.registration_id), person_id: str(r.person_id), campaign_id: strOrNull(r.campaign_id),
    registered_at: toMs(r.registered_at) ?? 0,
  }))

  const history: RegHistory[] = dedupe(need('history'), r => str(r.history_id), 'registration_history', stats).map(r => ({
    history_id: str(r.history_id), registration_id: str(r.registration_id), person_id: str(r.person_id),
    campaign_id: strOrNull(r.campaign_id), effective_at: toMs(r.effective_at) ?? 0, status: str(r.status).toLowerCase(),
  }))

  const checkins: Checkin[] = dedupe(need('checkins'), r => str(r.event_id), 'checkins', stats).map(r => ({
    event_id: str(r.event_id), person_id: str(r.person_id), registration_id: strOrNull(r.registration_id),
    campaign_id: strOrNull(r.campaign_id), occurred_at: toMs(r.occurred_at) ?? 0,
    result: str(r.result).toLowerCase(), verification: str(r.verification).toLowerCase(), source: str(r.source).toLowerCase(),
  }))

  const targets: Target[] = need('targets').map(r => ({
    effective_at: toMs(r.effective_at) ?? 0,
    identified_external_people_goal: num(r.identified_external_people_goal),
    registration_goal: num(r.registration_goal),
    unique_external_visitors_goal: num(r.unique_external_visitors_goal),
    marketing_budget_inr: num(r.marketing_budget_inr),
    target_version: str(r.target_version), source: 'dataset' as const,
  })).sort((a, b) => a.effective_at - b.effective_at)

  const ownerList: Owner[] = [...owners].map(([owner_id, owner_name]) => ({ owner_id, owner_name }))
    .sort((a, b) => a.owner_id.localeCompare(b.owner_id))

  return {
    event, people, interactions, registrations, history, checkins, import_stats: stats,
    source_label: sourceLabel, imported_at: Date.now(),
    campaigns, daily, targets, owners: ownerList,
  }
}

/** Resolves a logical table from a dictionary of sheet/file names -> rows. */
export function resolverFrom(sheets: Record<string, Rows>) {
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')
  const byNorm = new Map(Object.entries(sheets).map(([k, v]) => [norm(k.replace(/^.*[\\/]/, '')), v]))
  return (table: string): Rows | null => {
    const t = TABLES[table]
    return byNorm.get(norm(t.sheet)) ?? byNorm.get(norm(t.csv)) ?? byNorm.get(norm(t.csv.replace('.csv', ''))) ?? null
  }
}
