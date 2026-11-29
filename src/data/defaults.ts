import type { Dataset, EditableData, Settings, Task, Workspace } from './types'

export const WORKSPACE_VERSION = 1

export function defaultSettings(ds: Pick<Dataset, 'event' | 'daily'>): Settings {
  const lastDaily = ds.daily.map(d => d.activity_date).sort().at(-1)
  return {
    snapshot_date: ds.event.history_end || lastDaily || new Date().toISOString().slice(0, 10),
    attribution: 'registration_source',
    show_rate_assumption: 0.69,
    walkin_share_assumption: 0.06,
    elasticity: 0.3,
    scale_ratio: 0.6,
    stop_ratio: 1.6,
    optout_stop_rate: 0.08,
    min_volume: 30,
  }
}

const t0 = Date.UTC(2025, 2, 20, 4, 0) // 20 Mar 2025, 09:30 IST

/** Example action items tied to the 2025 data, so the task board is not empty on first load. */
export function seedTasks(): Task[] {
  const mk = (id: number, p: Partial<Task>): Task => ({
    id: `T-${String(id).padStart(3, '0')}`, title: '', description: '', owner_id: 'T03', campaign_id: null, due_date: '2025-04-25',
    status: 'todo', priority: 'medium', origin: 'seed', created_at: t0, updated_at: t0, ...p,
  })
  return [
    mk(1, { title: 'Cap Paid Social at retargeting-only budget', description: 'Cost per registration ~1.6× blended and the highest opt-outs. Keep ₹25k retargeting registrants\' lookalikes; pause cold prospecting.', owner_id: 'T04', campaign_id: 'C02', due_date: '2025-03-24', status: 'done', priority: 'high' }),
    mk(2, { title: 'Recruit 10 more partner colleges for group registrations', description: 'College Partnerships has the best identified→registered (90%) and confirmed rates. Target club leads in 10 new colleges.', owner_id: 'T03', campaign_id: 'C04', due_date: '2025-03-31', status: 'done', priority: 'high' }),
    mk(3, { title: 'Move creator deals to pay-per-registration', description: 'Creator Partners has the highest cost per registration. Renegotiate remaining posts on a per-registration fee.', owner_id: 'T05', campaign_id: 'C03', due_date: '2025-03-28', status: 'in_progress', priority: 'medium' }),
    mk(4, { title: 'Auto-promote waitlisted registrants', description: '88 registrants sat on the waitlist and none attended. Release capacity daily from cancellations.', owner_id: 'T06', campaign_id: null, due_date: '2025-04-08', status: 'blocked', priority: 'high' }),
    mk(5, { title: 'Day-before WhatsApp reminder + QR pass to all confirmed', description: 'Lift confirmed→attended above 77%.', owner_id: 'T04', campaign_id: null, due_date: '2025-04-11', status: 'done', priority: 'high' }),
    mk(6, { title: 'Post-event survey of registered no-shows', description: '~875 registrants did not attend. Learn why (timing, travel, line length) before next edition planning.', owner_id: 'T06', campaign_id: null, due_date: '2025-04-27', status: 'todo', priority: 'medium' }),
    mk(7, { title: 'Double referral rewards for 3+ friend invites', description: 'Student Referrals has the lowest cost per visitor. Test a squad reward tier.', owner_id: 'T06', campaign_id: 'C05', due_date: '2025-04-30', status: 'todo', priority: 'medium' }),
    mk(8, { title: 'Gate throughput plan for next edition', description: 'Peak hour (12 Apr 18:00) saw 400 verified admissions. Plan lanes/staggered entry for 2× volume.', owner_id: 'T03', campaign_id: null, due_date: '2025-05-05', status: 'todo', priority: 'low' }),
  ]
}

export function newWorkspace(editable: EditableData, ds: Pick<Dataset, 'event' | 'daily'>): Workspace {
  return { version: WORKSPACE_VERSION, editable, tasks: seedTasks(), decisions: [], settings: defaultSettings(ds), updated_at: Date.now() }
}
