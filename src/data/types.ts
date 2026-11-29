// Core data model. All timestamps are epoch milliseconds (absolute instants);
// they are displayed in Asia/Kolkata. Dates (activity_date) are 'YYYY-MM-DD' in IST.

export type PersonType = 'external' | 'internal' | 'staff' | 'test' | string
export type RegStatus = 'interested' | 'confirmed' | 'cancelled' | 'waitlisted' | string

export interface EventInfo {
  event_name: string
  history_start: string // YYYY-MM-DD
  history_end: string
  event_starts_at: number
  event_ends_at: number
  timezone: string
  currency: string
}

export type CampaignStatus = 'active' | 'scaling' | 'changing' | 'paused' | 'stopped' | 'planned'

export interface Campaign {
  campaign_id: string
  campaign_name: string
  channel: string
  target_audience: string
  objective: string
  owner_id: string
  owner_name: string
  created_at: number | null
  planned_start_at: number | null
  planned_end_at: number | null
  // management fields (not in source data; edited in the app)
  status: CampaignStatus
  planned_budget_inr: number | null
  notes: string
  source: 'dataset' | 'app'
}

export interface DailyRow {
  activity_id: string
  campaign_id: string
  activity_date: string
  impressions: number
  clicks: number
  reported_reach: number
  landing_page_sessions: number
  registration_starts: number
  marketing_spend_inr: number
  platform: string
  owner_id: string
  source: 'dataset' | 'app'
}

export interface Person {
  person_id: string
  person_name: string
  person_type: PersonType
  first_seen_at: number
  first_touch_source: string
  first_campaign_id: string | null
  owner_id: string | null
}

export interface Interaction {
  interaction_id: string
  person_id: string
  campaign_id: string | null
  occurred_at: number
  event_type: string
}

export interface Registration {
  registration_id: string
  person_id: string
  campaign_id: string | null
  registered_at: number
}

export interface RegHistory {
  history_id: string
  registration_id: string
  person_id: string
  campaign_id: string | null
  effective_at: number
  status: RegStatus
}

export interface Checkin {
  event_id: string
  person_id: string
  registration_id: string | null
  campaign_id: string | null
  occurred_at: number
  result: string
  verification: string
  source: string
}

export interface Target {
  effective_at: number
  identified_external_people_goal: number
  registration_goal: number
  unique_external_visitors_goal: number
  marketing_budget_inr: number
  target_version: string
  source: 'dataset' | 'app'
}

export interface Owner {
  owner_id: string
  owner_name: string
}

export interface ImportStats {
  table: string
  rows_read: number
  duplicate_ids_removed: number
}

/** Large, person-level tables. Replaced only by an import. */
export interface CoreData {
  event: EventInfo
  people: Person[]
  interactions: Interaction[]
  registrations: Registration[]
  history: RegHistory[]
  checkins: Checkin[]
  import_stats: ImportStats[]
  source_label: string
  imported_at: number
}

/** Small tables the team edits in the app. */
export interface EditableData {
  campaigns: Campaign[]
  daily: DailyRow[]
  targets: Target[]
  owners: Owner[]
}

export interface Dataset extends CoreData, EditableData {}

export type TaskStatus = 'todo' | 'in_progress' | 'blocked' | 'done'
export type Priority = 'high' | 'medium' | 'low'

export interface Task {
  id: string
  title: string
  description: string
  owner_id: string
  campaign_id: string | null
  due_date: string // YYYY-MM-DD
  status: TaskStatus
  priority: Priority
  origin: 'manual' | 'recommendation' | 'ai_copilot' | 'seed'
  created_at: number
  updated_at: number
}

export interface DecisionLog {
  id: string
  at: number
  actor: 'user' | 'ai_copilot (user-confirmed)' | 'system'
  kind: string
  summary: string
  detail?: Record<string, unknown>
}

export interface Settings {
  snapshot_date: string // YYYY-MM-DD, end of day IST
  attribution: 'registration_source' | 'first_touch'
  show_rate_assumption: number // used for pre-event projections
  walkin_share_assumption: number // share of visitors who are walk-ins (pre-event projection)
  elasticity: number // diminishing returns used by reallocation simulator
  scale_ratio: number // unit cost <= scale_ratio * blended -> scale candidate
  stop_ratio: number // unit cost >= stop_ratio * blended -> stop/cut candidate
  optout_stop_rate: number // opt-out share of identified people that triggers stop
  min_volume: number // minimum registrations before a campaign is judged
}

export interface Workspace {
  version: number
  editable: EditableData
  tasks: Task[]
  decisions: DecisionLog[]
  settings: Settings
  updated_at: number
}
