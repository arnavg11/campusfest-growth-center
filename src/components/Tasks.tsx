import { useState } from 'react'
import { addDays } from '../analytics/engine'
import { deleteTask, upsertTask } from '../data/store'
import type { Priority, Task, TaskStatus } from '../data/types'
import { shortDate } from '../lib/format'
import { useSnap } from '../lib/hooks'
import { Badge, Card, Empty, Field, Modal } from './ui'

const COLS: { id: TaskStatus; label: string }[] = [
  { id: 'todo', label: 'To do' }, { id: 'in_progress', label: 'In progress' }, { id: 'blocked', label: 'Blocked' }, { id: 'done', label: 'Done' },
]
const ORIGIN: Record<string, string> = { manual: 'Manual', recommendation: 'From recommendation', ai_copilot: 'AI copilot', seed: 'Example' }

export default function Tasks() {
  const { ws, ds, s } = useSnap()
  const [owner, setOwner] = useState('')
  const [camp, setCamp] = useState('')
  const [edit, setEdit] = useState<Partial<Task> | null>(null)
  const tasks = ws.tasks.filter(t => (!owner || t.owner_id === owner) && (!camp || (camp === '_none' ? !t.campaign_id : t.campaign_id === camp)))
  const overdue = tasks.filter(t => t.status !== 'done' && t.due_date < s.date).length
  const cname = (id: string | null) => (id ? ds.campaigns.find(c => c.campaign_id === id)?.campaign_name ?? id : null)
  return (
    <div className="stack">
      <Card title="Tasks & action items" subtitle={`Due dates are judged against the snapshot date (${s.date}). ${overdue} overdue in this view.`}
        actions={<>
          <select aria-label="Filter by owner" value={owner} onChange={e => setOwner(e.target.value)}><option value="">All owners</option>{ds.owners.map(o => <option key={o.owner_id} value={o.owner_id}>{o.owner_name}</option>)}</select>
          <select aria-label="Filter by campaign" value={camp} onChange={e => setCamp(e.target.value)}><option value="">All campaigns</option><option value="_none">No campaign</option>{ds.campaigns.map(c => <option key={c.campaign_id} value={c.campaign_id}>{c.campaign_name}</option>)}</select>
          <button className="primary" onClick={() => setEdit({ title: '', status: 'todo', priority: 'medium', due_date: addDays(s.date, 7), owner_id: ds.owners[0]?.owner_id })}>+ New task</button>
        </>}>
        <div className="board">
          {COLS.map(col => {
            const items = tasks.filter(t => t.status === col.id).sort((a, b) => a.due_date.localeCompare(b.due_date))
            return (
              <div key={col.id} className="col" onDragOver={e => e.preventDefault()} onDrop={e => { const id = e.dataTransfer.getData('text/plain'); const t = ws.tasks.find(x => x.id === id); if (t && t.status !== col.id) upsertTask({ ...t, status: col.id }) }}>
                <h4>{col.label} <span className="muted small">{items.length}</span></h4>
                {items.length ? items.map(t => {
                  const late = t.status !== 'done' && t.due_date < s.date
                  return (
                    <div key={t.id} className={`task p-${t.priority} ${late ? 'late' : ''}`} draggable onDragStart={e => e.dataTransfer.setData('text/plain', t.id)} onClick={() => setEdit(t)}>
                      <div className="task-h"><span className="muted small">{t.id}</span><Badge tone={t.priority}>{t.priority}</Badge></div>
                      <div className="task-t">{t.title}</div>
                      <div className="small muted">{s.ownerName(t.owner_id)}{cname(t.campaign_id) ? ` · ${cname(t.campaign_id)}` : ''}</div>
                      <div className={`small ${late ? 'bad' : 'muted'}`}>{late ? '⚠ Overdue · ' : 'Due '}{shortDate(t.due_date)} · {ORIGIN[t.origin]}</div>
                      <select aria-label="Status" className="mini" value={t.status} onClick={e => e.stopPropagation()} onChange={e => upsertTask({ ...t, status: e.target.value as TaskStatus })}>{COLS.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}</select>
                    </div>
                  )
                }) : <Empty>—</Empty>}
              </div>
            )
          })}
        </div>
      </Card>
      {edit && <TaskForm initial={edit} onClose={() => setEdit(null)} />}
    </div>
  )
}

function TaskForm({ initial, onClose }: { initial: Partial<Task>; onClose: () => void }) {
  const { ds } = useSnap()
  const [t, setT] = useState<Partial<Task>>(initial)
  const set = (p: Partial<Task>) => setT(x => ({ ...x, ...p }))
  return (
    <Modal title={t.id ? `Task ${t.id}` : 'New task'} onClose={onClose}>
      <div className="form">
        <Field label="Title"><input value={t.title ?? ''} onChange={e => set({ title: e.target.value })} /></Field>
        <Field label="Description"><textarea rows={4} value={t.description ?? ''} onChange={e => set({ description: e.target.value })} /></Field>
        <Field label="Owner"><select value={t.owner_id} onChange={e => set({ owner_id: e.target.value })}>{ds.owners.map(o => <option key={o.owner_id} value={o.owner_id}>{o.owner_name}</option>)}</select></Field>
        <Field label="Campaign"><select value={t.campaign_id ?? ''} onChange={e => set({ campaign_id: e.target.value || null })}><option value="">— none —</option>{ds.campaigns.map(c => <option key={c.campaign_id} value={c.campaign_id}>{c.campaign_name}</option>)}</select></Field>
        <Field label="Due date"><input type="date" value={t.due_date ?? ''} onChange={e => set({ due_date: e.target.value })} /></Field>
        <Field label="Priority"><select value={t.priority} onChange={e => set({ priority: e.target.value as Priority })}><option>high</option><option>medium</option><option>low</option></select></Field>
        <Field label="Status"><select value={t.status} onChange={e => set({ status: e.target.value as TaskStatus })}>{COLS.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}</select></Field>
      </div>
      <div className="row gap end">
        {t.id && <button className="danger" onClick={() => { if (confirm(`Delete ${t.id}?`)) { deleteTask(t.id!); onClose() } }}>Delete</button>}
        <span className="grow" />
        <button className="ghost" onClick={onClose}>Cancel</button>
        <button className="primary" disabled={!t.title?.trim() || !t.due_date} onClick={() => { upsertTask(t as Task); onClose() }}>Save</button>
      </div>
    </Modal>
  )
}
