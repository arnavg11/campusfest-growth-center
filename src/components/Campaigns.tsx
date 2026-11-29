import { useMemo, useState } from 'react'
import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { campaignMetrics, dailySeries, funnel, weekly, UNATTRIBUTED, type CampaignMetrics } from '../analytics/engine'
import { diagnose } from '../analytics/rules'
import { deleteCampaign, deleteDaily, nextId, upsertCampaign, upsertDaily, upsertTask } from '../data/store'
import type { Campaign, CampaignStatus, DailyRow } from '../data/types'
import { addDays } from '../analytics/engine'
import { campaignColor, inr, num, pct, shortDate } from '../lib/format'
import { useSnap } from '../lib/hooks'
import { Badge, Card, Empty, Field, Modal, Verdict } from './ui'

const AX = { stroke: '#c2c2c2', tick: { fill: '#666', fontSize: 11 } }
const STATUSES: CampaignStatus[] = ['active', 'scaling', 'changing', 'paused', 'stopped', 'planned']

type Col = { key: keyof CampaignMetrics; label: string; fmt: (v: any) => string; pre?: boolean; post?: boolean }
const COLS: Col[] = [
  { key: 'spend', label: 'Spend', fmt: v => inr(v) },
  { key: 'clicks', label: 'Clicks', fmt: v => num(v) },
  { key: 'ctr', label: 'CTR', fmt: v => pct(v, 1) },
  { key: 'identified', label: 'Identified', fmt: v => num(v) },
  { key: 'registrations', label: 'Regs', fmt: v => num(v) },
  { key: 'identified_to_registered', label: 'Ident→Reg', fmt: v => pct(v) },
  { key: 'active_confirmed', label: 'Confirmed', fmt: v => num(v) },
  { key: 'visitors', label: 'Visitors', fmt: v => num(v), post: true },
  { key: 'show_rate', label: 'Show rate', fmt: v => pct(v), post: true },
  { key: 'cost_per_registration', label: 'Cost/reg', fmt: v => inr(v) },
  { key: 'cost_per_visitor', label: 'Cost/visitor', fmt: v => inr(v), post: true },
  { key: 'optout_rate', label: 'Opt-out', fmt: v => pct(v, 1) },
  { key: 'registrations_last7', label: 'Regs 7d', fmt: v => num(v), pre: true },
]

export default function Campaigns({ focus, onFocus }: { focus: string | null; onFocus: (id: string | null) => void }) {
  const { s, ds, campaignIds } = useSnap()
  const pre = s.phase === 'pre_event' || s.phase === 'pre_campaign'
  const cm = useMemo(() => campaignMetrics(s), [s])
  const dx = useMemo(() => Object.fromEntries(diagnose(s).map(d => [d.campaign_id, d])), [s])
  const [sort, setSort] = useState<{ k: keyof CampaignMetrics; dir: 1 | -1 }>({ k: 'spend', dir: -1 })
  const [creating, setCreating] = useState(false)
  const cols = COLS.filter(c => (pre ? !c.post : !c.pre))
  const rows = [...cm].sort((a, b) => (a.campaign_id === UNATTRIBUTED ? 1 : b.campaign_id === UNATTRIBUTED ? -1 : (((a[sort.k] as number) ?? -1) - ((b[sort.k] as number) ?? -1)) * sort.dir))
  const focused = focus ? ds.campaigns.find(c => c.campaign_id === focus) : null

  return (
    <div className="stack">
      <Card title="All campaigns" subtitle="Click a row to manage it. Edits to status, budget, owner and daily records save immediately and update every metric." actions={<button className="primary" onClick={() => setCreating(true)}>+ New campaign</button>}>
        <div className="scroll-x">
          <table className="tbl">
            <thead><tr>
              <th>Campaign</th><th>Owner</th><th>Status</th>
              {cols.map(c => <th key={c.key} className="r sortable" onClick={() => setSort(x => ({ k: c.key, dir: x.k === c.key ? (x.dir * -1 as 1 | -1) : -1 }))}>{c.label}{sort.k === c.key ? (sort.dir === -1 ? ' ↓' : ' ↑') : ''}</th>)}
              <th className="r">Planned budget</th><th>Verdict</th>
            </tr></thead>
            <tbody>
              {rows.map(m => (
                <tr key={m.campaign_id} className={`${m.campaign_id === UNATTRIBUTED ? 'muted' : 'click'} ${focus === m.campaign_id ? 'sel' : ''}`} onClick={() => m.campaign_id !== UNATTRIBUTED && onFocus(m.campaign_id)}>
                  <td><span className="dot" style={{ background: campaignColor(campaignIds, m.campaign_id) }} />{m.campaign_name}<div className="muted small">{m.channel}</div></td>
                  <td>{m.owner_name}</td>
                  <td>{m.campaign_id !== UNATTRIBUTED && <Badge tone={m.status}>{m.status}</Badge>}</td>
                  {cols.map(c => <td key={c.key} className="r">{c.fmt(m[c.key])}</td>)}
                  <td className="r">{m.planned_budget_inr ? <>{inr(m.planned_budget_inr)}<div className={`small ${m.budget_used! > 1 ? 'bad' : 'muted'}`}>{pct(m.budget_used)} used</div></> : <span className="muted">—</span>}</td>
                  <td>{dx[m.campaign_id] && <Verdict v={dx[m.campaign_id].verdict} />}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      {focused ? <Detail key={focused.campaign_id} c={focused} onClose={() => onFocus(null)} /> : <Empty>Select a campaign above to see its funnel, trend, diagnosis and daily records.</Empty>}
      {creating && <CampaignForm onClose={() => setCreating(false)} onSaved={id => { setCreating(false); onFocus(id) }} />}
    </div>
  )
}

function Detail({ c, onClose }: { c: Campaign; onClose: () => void }) {
  const { s, ds, campaignIds } = useSnap()
  const pre = s.phase === 'pre_event' || s.phase === 'pre_campaign'
  const m = useMemo(() => campaignMetrics(s).find(x => x.campaign_id === c.campaign_id), [s, c.campaign_id])
  const d = useMemo(() => diagnose(s).find(x => x.campaign_id === c.campaign_id), [s, c.campaign_id])
  const fn = useMemo(() => funnel(s, c.campaign_id), [s, c.campaign_id])
  const series = useMemo(() => dailySeries(s, c.campaign_id), [s, c.campaign_id])
  const wk = useMemo(() => weekly(series), [series])
  const [editing, setEditing] = useState(false)
  const [dailyEdit, setDailyEdit] = useState<DailyRow | null>(null)
  const [taskMsg, setTaskMsg] = useState('')
  const rows = ds.daily.filter(r => r.campaign_id === c.campaign_id).sort((a, b) => b.activity_date.localeCompare(a.activity_date))
  const color = campaignColor(campaignIds, c.campaign_id)
  const createTask = (action: string) => {
    const t = upsertTask({ title: `${c.campaign_name}: ${action.replace(/\.$/, '').slice(0, 90)}`, description: [`Verdict: ${d?.verdict}.`, ...(d?.reasons ?? [])].join(' '), owner_id: c.owner_id, campaign_id: c.campaign_id, due_date: addDays(s.date, 7), priority: d?.verdict === 'stop' ? 'high' : 'medium', origin: 'recommendation' })
    setTaskMsg(`Created ${t.id}`)
  }
  return (
    <Card title={<><span className="dot" style={{ background: color }} />{c.campaign_name} <Badge tone={c.status}>{c.status}</Badge></>}
      subtitle={`${c.channel} · owner ${s.ownerName(c.owner_id)} · ${c.objective}`}
      actions={<><button onClick={() => setEditing(true)}>Edit campaign</button>{c.source === 'app' && <button className="danger" onClick={() => { if (confirm(`Delete ${c.campaign_name} and its daily records?`)) { deleteCampaign(c.campaign_id); onClose() } }}>Delete</button>}<button className="ghost" onClick={onClose}>✕</button></>}>
      <div className="detail-grid">
        <div>
          <h4>Diagnosis {d && <Verdict v={d.verdict} />}</h4>
          {d ? <>
            <ul className="small">{d.reasons.map((r, i) => <li key={i}>{r}</li>)}</ul>
            {d.bottleneck && <p className="small"><strong>Bottleneck:</strong> {d.bottleneck.stage} at {pct(d.bottleneck.campaign_rate)} vs {pct(d.bottleneck.overall_rate)} overall ({pct(d.bottleneck.gap_pct)}).</p>}
            <h4>Suggested actions</h4>
            <ul className="small actions">{d.actions.map((a, i) => <li key={i}>{a} <button className="link" onClick={() => createTask(a)}>Create task</button></li>)}</ul>
            {taskMsg && <p className="small good">{taskMsg} — see Tasks.</p>}
          </> : <p className="muted small">No diagnosis available.</p>}
          {c.notes && <><h4>Notes</h4><p className="small pre-wrap">{c.notes}</p></>}
        </div>
        <div>
          <h4>Funnel</h4>
          <table className="tbl compact">
            <tbody>{fn.map((f, i) => <tr key={f.key}><td>{f.label}{f.kind === 'anonymous' && <span className="muted small"> (anon.)</span>}</td><td className="r">{num(f.value)}</td><td className="r muted small">{i ? pct(f.conv_from_prev, 1) : ''}</td></tr>)}</tbody>
          </table>
          {m && <div className="mini-kpis small">
            <div>Spend <strong>{inr(m.spend)}</strong></div>
            <div>Cost/identified <strong>{inr(m.cost_per_identified, 1)}</strong></div>
            <div>Cost/reg <strong>{inr(m.cost_per_registration, 1)}</strong></div>
            {!pre && <div>Cost/visitor <strong>{inr(m.cost_per_visitor, 1)}</strong></div>}
            <div>Opt-outs <strong>{num(m.opted_out)}</strong> ({pct(m.optout_rate, 1)})</div>
            <div>Email open→click <strong>{pct(m.emails_opened ? m.emails_clicked / m.emails_opened : null)}</strong></div>
            <div>Cancelled <strong>{num(m.cancelled)}</strong> · waitlisted <strong>{num(m.waitlisted)}</strong></div>
          </div>}
        </div>
      </div>
      <div className="two">
        <div>
          <h4>Daily registrations</h4>
          <ResponsiveContainer width="100%" height={200}>
            <LineChart data={series} margin={{ top: 6, right: 8, left: 0, bottom: 0 }}>
              <CartesianGrid stroke="#e7e7e7" vertical={false} />
              <XAxis dataKey="date" tickFormatter={shortDate} minTickGap={30} {...AX} />
              <YAxis {...AX} width={32} allowDecimals={false} />
              <Tooltip labelFormatter={l => shortDate(String(l))} />
              <Line isAnimationActive={false} name="Registrations" dataKey="registrations" stroke={color} strokeWidth={2} dot={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
        <div>
          <h4>Weekly spend</h4>
          <ResponsiveContainer width="100%" height={200}>
            <BarChart data={wk} margin={{ top: 6, right: 8, left: 8, bottom: 0 }}>
              <CartesianGrid stroke="#e7e7e7" vertical={false} />
              <XAxis dataKey="week_start" tickFormatter={v => shortDate(String(v))} minTickGap={20} {...AX} />
              <YAxis {...AX} width={48} tickFormatter={v => `₹${Math.round(v / 1000)}k`} />
              <Tooltip labelFormatter={l => `Week of ${shortDate(String(l))}`} formatter={(v: any) => [inr(v), 'Spend']} />
              <Bar isAnimationActive={false} dataKey="spend" fill={color} radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
      <div className="card-h"><h4>Daily marketing records ({rows.length})</h4>
        <button onClick={() => setDailyEdit({ activity_id: nextId(`APP-${c.campaign_id}-`, ds.daily.filter(r => r.activity_id.startsWith(`APP-${c.campaign_id}-`)).map(r => r.activity_id)), campaign_id: c.campaign_id, activity_date: s.date, impressions: 0, clicks: 0, reported_reach: 0, landing_page_sessions: 0, registration_starts: 0, marketing_spend_inr: 0, platform: 'manual entry', owner_id: c.owner_id, source: 'app' })}>+ Add day</button>
      </div>
      <div className="scroll-y">
        <table className="tbl compact">
          <thead><tr><th>Date</th><th className="r">Spend</th><th className="r">Impr.</th><th className="r">Clicks</th><th className="r">Sessions</th><th className="r">Form starts</th><th>Source</th><th /></tr></thead>
          <tbody>{rows.map(r => (
            <tr key={r.activity_id} className={r.activity_date > s.date ? 'future' : ''}>
              <td>{r.activity_date}{r.activity_date > s.date && <span className="muted small"> (after snapshot)</span>}</td>
              <td className="r">{inr(r.marketing_spend_inr)}</td><td className="r">{num(r.impressions)}</td><td className="r">{num(r.clicks)}</td>
              <td className="r">{num(r.landing_page_sessions)}</td><td className="r">{num(r.registration_starts)}</td>
              <td className="small muted">{r.source === 'app' ? 'edited in app' : 'dataset'}</td>
              <td className="r nowrap"><button className="link" onClick={() => setDailyEdit(r)}>Edit</button> <button className="link danger" onClick={() => confirm(`Delete record ${r.activity_id}?`) && deleteDaily(r.activity_id)}>Delete</button></td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      {editing && <CampaignForm initial={c} onClose={() => setEditing(false)} onSaved={() => setEditing(false)} />}
      {dailyEdit && <DailyForm initial={dailyEdit} onClose={() => setDailyEdit(null)} />}
    </Card>
  )
}

function CampaignForm({ initial, onClose, onSaved }: { initial?: Campaign; onClose: () => void; onSaved: (id: string) => void }) {
  const { ds, s } = useSnap()
  const [c, setC] = useState<Campaign>(initial ?? {
    campaign_id: nextId('C', ds.campaigns.map(x => x.campaign_id)).replace(/^C0+(\d\d)$/, 'C$1'), campaign_name: '', channel: '', target_audience: '', objective: '',
    owner_id: ds.owners[0]?.owner_id ?? '', owner_name: ds.owners[0]?.owner_name ?? '', created_at: Date.now(), planned_start_at: null, planned_end_at: null,
    status: 'planned', planned_budget_inr: null, notes: '', source: 'app',
  })
  const set = (p: Partial<Campaign>) => setC(x => ({ ...x, ...p }))
  const valid = c.campaign_name.trim() && c.channel.trim() && c.owner_id
  return (
    <Modal title={initial ? `Edit ${initial.campaign_name}` : 'New campaign'} onClose={onClose}>
      <div className="form">
        <Field label="Name"><input value={c.campaign_name} onChange={e => set({ campaign_name: e.target.value })} /></Field>
        <Field label="Channel"><input value={c.channel} onChange={e => set({ channel: e.target.value })} placeholder="e.g. referrals, paid_social" /></Field>
        <Field label="Owner"><select value={c.owner_id} onChange={e => set({ owner_id: e.target.value, owner_name: ds.owners.find(o => o.owner_id === e.target.value)?.owner_name ?? '' })}>{ds.owners.map(o => <option key={o.owner_id} value={o.owner_id}>{o.owner_name} ({o.owner_id})</option>)}</select></Field>
        <Field label="Status"><select value={c.status} onChange={e => set({ status: e.target.value as CampaignStatus })}>{STATUSES.map(x => <option key={x}>{x}</option>)}</select></Field>
        <Field label="Planned budget (₹)" hint="Management plan; spend comes from daily records"><input type="number" min={0} value={c.planned_budget_inr ?? ''} onChange={e => set({ planned_budget_inr: e.target.value === '' ? null : Number(e.target.value) })} /></Field>
        <Field label="Target audience"><input value={c.target_audience} onChange={e => set({ target_audience: e.target.value })} /></Field>
        <Field label="Objective"><input value={c.objective} onChange={e => set({ objective: e.target.value })} /></Field>
        <Field label="Notes"><textarea rows={3} value={c.notes} onChange={e => set({ notes: e.target.value })} /></Field>
      </div>
      <p className="small muted">As of {s.date}. Campaign ID {c.campaign_id}.</p>
      <div className="row gap end"><button className="ghost" onClick={onClose}>Cancel</button><button className="primary" disabled={!valid} onClick={() => { upsertCampaign(c); onSaved(c.campaign_id) }}>Save</button></div>
    </Modal>
  )
}

function DailyForm({ initial, onClose }: { initial: DailyRow; onClose: () => void }) {
  const [r, setR] = useState<DailyRow>(initial)
  const n = (k: keyof DailyRow) => (e: React.ChangeEvent<HTMLInputElement>) => setR(x => ({ ...x, [k]: e.target.value === '' ? 0 : Number(e.target.value) }))
  return (
    <Modal title={`Daily record ${r.activity_id}`} onClose={onClose}>
      <div className="form">
        <Field label="Date (IST)"><input type="date" value={r.activity_date} onChange={e => setR(x => ({ ...x, activity_date: e.target.value }))} /></Field>
        <Field label="Net spend (₹)" hint="Negative = vendor credit"><input type="number" value={r.marketing_spend_inr} onChange={n('marketing_spend_inr')} /></Field>
        <Field label="Impressions"><input type="number" min={0} value={r.impressions} onChange={n('impressions')} /></Field>
        <Field label="Clicks"><input type="number" min={0} value={r.clicks} onChange={n('clicks')} /></Field>
        <Field label="Reported reach"><input type="number" min={0} value={r.reported_reach} onChange={n('reported_reach')} /></Field>
        <Field label="Landing sessions"><input type="number" min={0} value={r.landing_page_sessions} onChange={n('landing_page_sessions')} /></Field>
        <Field label="Form starts"><input type="number" min={0} value={r.registration_starts} onChange={n('registration_starts')} /></Field>
      </div>
      <div className="row gap end"><button className="ghost" onClick={onClose}>Cancel</button><button className="primary" disabled={!r.activity_date} onClick={() => { upsertDaily({ ...r, source: 'app' }); onClose() }}>Save</button></div>
    </Modal>
  )
}
