// App state store (framework-agnostic so the AI copilot's tools can read and write the same state as the UI).
import { useSyncExternalStore } from 'react'
import { decodeCore, splitDataset } from './codec'
import { newWorkspace, WORKSPACE_VERSION, defaultSettings } from './defaults'
import { adapter } from './persist'
import type { Campaign, CoreData, DailyRow, Dataset, DecisionLog, Settings, Target, Task, Workspace } from './types'

export interface PendingAction {
  id: string
  kind: 'create_task' | 'update_task' | 'update_campaign' | 'reallocate_budget'
  summary: string
  payload: Record<string, unknown>
  created_at: number
}

export interface State {
  status: 'loading' | 'ready' | 'error'
  error?: string
  core: CoreData | null
  ws: Workspace | null
  ds: Dataset | null
  save: 'idle' | 'saving' | 'saved' | 'error'
  saveError?: string
  lastSavedAt?: number
  storage: { kind: string; label: string }
  coreIsOriginal: boolean
  pending: PendingAction[]
}

let state: State = { status: 'loading', core: null, ws: null, ds: null, save: 'idle', storage: { kind: adapter.kind, label: adapter.label }, coreIsOriginal: true, pending: [] }
const listeners = new Set<() => void>()
const emit = () => listeners.forEach(l => l())

export const store = {
  get: () => state,
  subscribe(l: () => void) { listeners.add(l); return () => listeners.delete(l) },
}
export function useStore<T>(sel: (s: State) => T): T {
  return useSyncExternalStore(store.subscribe, () => sel(state), () => sel(state))
}

function merge(core: CoreData, ws: Workspace): Dataset { return { ...core, ...ws.editable } }

function setState(patch: Partial<State>) {
  state = { ...state, ...patch }
  if (state.core && state.ws && (patch.core || patch.ws)) state.ds = merge(state.core, state.ws)
  emit()
}

let saveTimer: ReturnType<typeof setTimeout> | null = null
function scheduleSave() {
  if (saveTimer) clearTimeout(saveTimer)
  setState({ save: 'saving' })
  saveTimer = setTimeout(async () => {
    try { await adapter.saveWorkspace(state.ws!); setState({ save: 'saved', lastSavedAt: Date.now(), saveError: undefined }) }
    catch (e) { setState({ save: 'error', saveError: (e as Error).message }) }
  }, 400)
}

/** Applies a change to the workspace and persists it. */
export function mutate(fn: (w: Workspace) => Workspace) {
  if (!state.ws) return
  const next = fn(state.ws)
  setState({ ws: { ...next, updated_at: Date.now() } })
  scheduleSave()
}

async function loadSeed(): Promise<{ core: CoreData; editable: Workspace['editable'] }> {
  const res = await fetch(`${import.meta.env.BASE_URL ?? '/'}seed.json`)
  if (!res.ok) throw new Error(`Could not load seed.json (${res.status})`)
  const raw = await res.json()
  return { core: decodeCore(raw.core), editable: raw.editable }
}

export async function init() {
  try {
    const seed = await loadSeed()
    const [savedCore, savedWs] = await Promise.all([adapter.loadCore().catch(() => null), adapter.loadWorkspace().catch(() => null)])
    const core = savedCore ?? seed.core
    let ws = savedWs && savedWs.version === WORKSPACE_VERSION ? savedWs : null
    if (!ws) { ws = newWorkspace(seed.editable, { event: core.event, daily: seed.editable.daily }); await adapter.saveWorkspace(ws).catch(() => {}) }
    ws = { ...ws, settings: { ...defaultSettings({ event: core.event, daily: ws.editable.daily }), ...ws.settings } }
    setState({ status: 'ready', core, ws, coreIsOriginal: !savedCore, save: 'saved' })
  } catch (e) {
    setState({ status: 'error', error: (e as Error).message })
  }
}

export async function reloadFromStorage() { setState({ status: 'loading' }); await init() }

// ---------- id helpers ----------
export function nextId(prefix: string, existing: string[]): string {
  const n = existing.map(id => Number(id.replace(/\D/g, ''))).filter(isFinite)
  return `${prefix}${String((n.length ? Math.max(...n) : 0) + 1).padStart(3, '0')}`
}
const uid = () => Math.random().toString(36).slice(2, 10)

// ---------- actions ----------
export function log(kind: string, summary: string, actor: DecisionLog['actor'] = 'user', detail?: Record<string, unknown>) {
  mutate(w => ({ ...w, decisions: [{ id: uid(), at: Date.now(), actor, kind, summary, detail }, ...w.decisions].slice(0, 500) }))
}

export function updateSettings(p: Partial<Settings>) { mutate(w => ({ ...w, settings: { ...w.settings, ...p } })) }

export function upsertCampaign(c: Campaign, actor: DecisionLog['actor'] = 'user') {
  const before = state.ws!.editable.campaigns.find(x => x.campaign_id === c.campaign_id)
  mutate(w => ({ ...w, editable: { ...w.editable, campaigns: before ? w.editable.campaigns.map(x => (x.campaign_id === c.campaign_id ? c : x)) : [...w.editable.campaigns, c] } }))
  if (!before) log('campaign_created', `Created campaign ${c.campaign_name} (${c.campaign_id})`, actor)
  else {
    const changes = (['status', 'planned_budget_inr', 'owner_id', 'campaign_name', 'notes', 'channel'] as const)
      .filter(k => before[k] !== c[k]).map(k => `${k}: ${before[k] ?? '—'} → ${c[k] ?? '—'}`)
    if (changes.length) log('campaign_updated', `${c.campaign_name}: ${changes.join('; ')}`, actor)
  }
}

export function deleteCampaign(id: string) {
  const c = state.ws!.editable.campaigns.find(x => x.campaign_id === id)
  if (!c || c.source !== 'app') return
  mutate(w => ({ ...w, editable: { ...w.editable, campaigns: w.editable.campaigns.filter(x => x.campaign_id !== id), daily: w.editable.daily.filter(d => d.campaign_id !== id) } }))
  log('campaign_deleted', `Deleted app-created campaign ${c.campaign_name}`)
}

export function upsertDaily(r: DailyRow) {
  const exists = state.ws!.editable.daily.some(x => x.activity_id === r.activity_id)
  mutate(w => ({ ...w, editable: { ...w.editable, daily: exists ? w.editable.daily.map(x => (x.activity_id === r.activity_id ? r : x)) : [...w.editable.daily, r] } }))
  log(exists ? 'daily_updated' : 'daily_added', `${exists ? 'Edited' : 'Added'} daily record ${r.activity_id} (${r.campaign_id}, ${r.activity_date}): spend ₹${r.marketing_spend_inr}, ${r.clicks} clicks`)
}
export function deleteDaily(id: string) {
  mutate(w => ({ ...w, editable: { ...w.editable, daily: w.editable.daily.filter(x => x.activity_id !== id) } }))
  log('daily_deleted', `Deleted daily record ${id}`)
}

export function upsertTarget(t: Target, index?: number) {
  mutate(w => {
    const ts = [...w.editable.targets]
    if (index !== undefined && index >= 0 && index < ts.length) ts[index] = t; else ts.push(t)
    return { ...w, editable: { ...w.editable, targets: ts.sort((a, b) => a.effective_at - b.effective_at) } }
  })
  log('targets_changed', `Targets "${t.target_version}": identified ${t.identified_external_people_goal}, registrations ${t.registration_goal}, visitors ${t.unique_external_visitors_goal}, budget ₹${t.marketing_budget_inr}`)
}
export function deleteTarget(index: number) {
  mutate(w => ({ ...w, editable: { ...w.editable, targets: w.editable.targets.filter((_, i) => i !== index) } }))
  log('targets_changed', 'Deleted a target version')
}

export function upsertTask(t: Partial<Task> & { title: string }, actor: DecisionLog['actor'] = 'user'): Task {
  const ws = state.ws!
  const existing = t.id ? ws.tasks.find(x => x.id === t.id) : undefined
  const now = Date.now()
  const task: Task = existing
    ? { ...existing, ...t, updated_at: now } as Task
    : {
      id: nextId('T-', ws.tasks.map(x => x.id)), description: '', owner_id: ws.editable.owners[0]?.owner_id ?? '',
      campaign_id: null, due_date: ws.settings.snapshot_date, status: 'todo', priority: 'medium', origin: 'manual',
      created_at: now, ...t, updated_at: now,
    } as Task
  mutate(w => ({ ...w, tasks: existing ? w.tasks.map(x => (x.id === task.id ? task : x)) : [task, ...w.tasks] }))
  log(existing ? 'task_updated' : 'task_created', `${existing ? 'Updated' : 'Created'} task ${task.id}: ${task.title}${existing && existing.status !== task.status ? ` (status ${existing.status} → ${task.status})` : ''}`, actor)
  return task
}
export function deleteTask(id: string) {
  mutate(w => ({ ...w, tasks: w.tasks.filter(t => t.id !== id) }))
  log('task_deleted', `Deleted task ${id}`)
}

export async function importDataset(ds: Dataset) {
  const { core, editable } = splitDataset(ds)
  await adapter.saveCore(core)
  const ws = { ...state.ws!, editable, settings: { ...state.ws!.settings, snapshot_date: defaultSettings(ds).snapshot_date } }
  setState({ core, ws, coreIsOriginal: false })
  scheduleSave()
  log('dataset_imported', `Imported dataset "${ds.source_label}" (${ds.people.length} people, ${ds.registrations.length} registrations, ${ds.checkins.length} check-ins). Campaigns, daily marketing and targets replaced from the file.`, 'user')
}

export async function resetToOriginal(keepTasks: boolean) {
  const seed = await loadSeed()
  await adapter.saveCore(null)
  const fresh = newWorkspace(seed.editable, { event: seed.core.event, daily: seed.editable.daily })
  const ws = keepTasks ? { ...fresh, tasks: state.ws!.tasks, decisions: state.ws!.decisions } : fresh
  setState({ core: seed.core, ws, coreIsOriginal: true })
  scheduleSave()
  log('dataset_reset', `Reset to original dataset${keepTasks ? ' (tasks kept)' : ''}.`, 'user')
}

// ---------- AI pending actions (require user confirmation) ----------
export function addPending(a: Omit<PendingAction, 'id' | 'created_at'>): PendingAction {
  const p = { ...a, id: `A${Date.now().toString(36)}${uid().slice(0, 3)}`, created_at: Date.now() }
  setState({ pending: [...state.pending, p] })
  return p
}
export function dismissPending(id: string) { setState({ pending: state.pending.filter(p => p.id !== id) }) }

/** Loads state directly (used by tests and embedded demos). */
export function hydrate(core: CoreData, ws: Workspace) { setState({ status: 'ready', core, ws, coreIsOriginal: true, pending: [] }) }
