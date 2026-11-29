import { useState } from 'react'
import { useStore, updateSettings } from './data/store'
import { addDays } from './analytics/engine'
import { longDate, relTime, shortDate } from './lib/format'
import { useSnap } from './lib/hooks'
import Overview from './components/Overview'
import Campaigns from './components/Campaigns'
import Decisions from './components/Decisions'
import Tasks from './components/Tasks'
import DataPanel from './components/DataPanel'
import Chat from './components/Chat'

const TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'campaigns', label: 'Campaigns' },
  { id: 'decisions', label: 'Decisions' },
  { id: 'tasks', label: 'Tasks' },
  { id: 'data', label: 'Data & settings' },
] as const
type Tab = typeof TABS[number]['id']

export default function App() {
  const status = useStore(s => s.status)
  const error = useStore(s => s.error)
  if (status === 'loading') return <div className="center muted">Loading growth center…</div>
  if (status === 'error') return <div className="center"><h2>Couldn't load data</h2><p className="muted">{error}</p></div>
  return <Shell />
}

function Shell() {
  const [tab, setTab] = useState<Tab>('overview')
  const [chatOpen, setChatOpen] = useState(true)
  const [focusCampaign, setFocusCampaign] = useState<string | null>(null)
  const { ds, ws, s } = useSnap()
  const save = useStore(x => x.save)
  const saveError = useStore(x => x.saveError)
  const lastSavedAt = useStore(x => x.lastSavedAt)
  const storage = useStore(x => x.storage)
  const pendingCount = useStore(x => x.pending.length)
  const start = ds.event.history_start, end = ds.event.history_end
  const days = Math.max(0, Math.round((Date.parse(end) - Date.parse(start)) / 86400000))
  const idx = Math.round((Date.parse(ws.settings.snapshot_date) - Date.parse(start)) / 86400000)
  const presets = [
    { label: 'Mid-campaign', date: addDays(start, Math.round(days * 0.45)) },
    { label: 'Event eve', date: addDays(s.eventStartDate, -1) },
    { label: 'Final', date: end },
  ]
  const phaseText = {
    pre_campaign: 'Before campaign start',
    pre_event: `Pre-event · ${s.daysToEvent} days to go · projections use stated assumptions`,
    during_event: 'Event in progress · partial attendance',
    post_event: 'Event complete · attendance is actual',
  }[s.phase]
  return (
    <div className={`app ${chatOpen ? 'chat-open' : ''}`}>
      <header className="top">
        <div className="brand">
          <div className="logo" aria-hidden>↗</div>
          <div><strong>{ds.event.event_name} Growth Center</strong><div className="muted small">Attendee growth · command center</div></div>
        </div>
        <div className="grow" />
        <div className="top-right">
          <select aria-label="Attribution model" value={ws.settings.attribution} onChange={e => updateSettings({ attribution: e.target.value as never })}>
            <option value="registration_source">Attribution: registration source</option>
            <option value="first_touch">Attribution: first touch</option>
          </select>
          <span className={`save s-${save}`} title={saveError ?? storage.label}>
            {save === 'saving' ? 'Saving…' : save === 'error' ? 'Save failed' : `Saved${lastSavedAt ? ' ' + relTime(lastSavedAt) : ''}`} · {storage.kind === 'supabase' ? 'Shared DB' : 'This browser'}
          </span>
          <button className="primary" onClick={() => setChatOpen(o => !o)}>{chatOpen ? 'Hide' : 'Ask'} AI analyst{pendingCount ? ` (${pendingCount})` : ''}</button>
        </div>
      </header>
      <div className="snapbar">
        <label className="small muted" htmlFor="snapdate">As of (end of day IST)</label>
        <input id="snapdate" type="date" value={ws.settings.snapshot_date} min={start} max={end} onChange={e => e.target.value && updateSettings({ snapshot_date: e.target.value })} />
        <input aria-label="Snapshot slider" className="slider" type="range" min={0} max={days} value={Math.min(Math.max(idx, 0), days)} onChange={e => updateSettings({ snapshot_date: addDays(start, Number(e.target.value)) })} />
        <div className="chips">{presets.map(p => <button key={p.label} className={`chip ${ws.settings.snapshot_date === p.date ? 'on' : ''}`} onClick={() => updateSettings({ snapshot_date: p.date })}>{p.label} · {shortDate(p.date)}</button>)}</div>
      </div>
      <div className="phase"><strong>{longDate(ws.settings.snapshot_date)}</strong> — {phaseText}{s.target ? ` · targets: ${s.target.target_version}` : ''}</div>
      <nav className="tabs" role="tablist">
        {TABS.map(t => <button key={t.id} role="tab" aria-selected={tab === t.id} className={tab === t.id ? 'on' : ''} onClick={() => setTab(t.id)}>{t.label}</button>)}
      </nav>
      <main className="main">
        {tab === 'overview' && <Overview onOpenCampaign={id => { setFocusCampaign(id); setTab('campaigns') }} />}
        {tab === 'campaigns' && <Campaigns focus={focusCampaign} onFocus={setFocusCampaign} />}
        {tab === 'decisions' && <Decisions />}
        {tab === 'tasks' && <Tasks />}
        {tab === 'data' && <DataPanel />}
      </main>
      {chatOpen && <Chat onClose={() => setChatOpen(false)} />}
    </div>
  )
}
