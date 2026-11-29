import { useMemo, useState } from 'react'
import { addDays, campaignMetrics, UNATTRIBUTED } from '../analytics/engine'
import { diagnose, simulate, type Verdict as V } from '../analytics/rules'
import { log, updateSettings, upsertCampaign, upsertTask } from '../data/store'
import { inr, num, pct, relTime } from '../lib/format'
import { useSnap } from '../lib/hooks'
import { Card, Empty, Field, Verdict } from './ui'

const GROUPS: { v: V; title: string; blurb: string }[] = [
  { v: 'scale', title: 'Double down', blurb: 'Cheapest outcomes with healthy quality — add budget in steps.' },
  { v: 'change', title: 'Change', blurb: 'Middling unit cost or a weak funnel step — fix before adding money.' },
  { v: 'stop', title: 'Stop / cut to floor', blurb: 'Too expensive or annoying people (opt-outs) — free the budget.' },
  { v: 'watch', title: 'Watch', blurb: 'Not enough volume to judge yet.' },
]

export default function Decisions() {
  const { s, ds, ws } = useSnap()
  const dx = useMemo(() => diagnose(s), [s])
  const cm = useMemo(() => campaignMetrics(s).filter(m => m.campaign_id !== UNATTRIBUTED), [s])
  const pre = s.phase === 'pre_event' || s.phase === 'pre_campaign'
  const [msg, setMsg] = useState('')
  const flash = (t: string) => { setMsg(t); setTimeout(() => setMsg(''), 4000) }
  const best = [...dx].filter(d => d.unit_cost !== null).sort((a, b) => (a.unit_cost ?? 0) - (b.unit_cost ?? 0))
  const worst = [...best].reverse()
  const [from, setFrom] = useState(worst[0]?.campaign_id ?? cm[0]?.campaign_id)
  const [to, setTo] = useState(best[0]?.campaign_id ?? cm[1]?.campaign_id)
  const fromSpend = cm.find(m => m.campaign_id === from)?.spend ?? 0
  const [amount, setAmount] = useState(Math.round(fromSpend * 0.3 / 1000) * 1000 || 10000)
  const sim = useMemo(() => (from && to && from !== to ? simulate(s, [{ from, to, amount }]) : null), [s, from, to, amount])
  const name = (id: string) => ds.campaigns.find(c => c.campaign_id === id)?.campaign_name ?? id

  const applySim = () => {
    if (!sim) return
    const fc = ds.campaigns.find(c => c.campaign_id === from)!, tc = ds.campaigns.find(c => c.campaign_id === to)!
    const fb = fc.planned_budget_inr ?? fromSpend, tb = tc.planned_budget_inr ?? (cm.find(m => m.campaign_id === to)?.spend ?? 0)
    upsertCampaign({ ...fc, planned_budget_inr: Math.max(0, fb - amount) })
    upsertCampaign({ ...tc, planned_budget_inr: tb + amount })
    log('budget_reallocated', `Moved ₹${amount.toLocaleString('en-IN')} planned budget ${fc.campaign_name} → ${tc.campaign_name}. Simulator estimate ${sim.delta >= 0 ? '+' : ''}${sim.delta.toFixed(0)} ${sim.outcome} (model, not evidence).`)
    upsertTask({ title: `Shift ₹${amount.toLocaleString('en-IN')} from ${fc.campaign_name} to ${tc.campaign_name}`, description: `Simulator: ${sim.delta >= 0 ? '+' : ''}${sim.delta.toFixed(0)} ${sim.outcome}. Watch ${tc.campaign_name}'s weekly ${pre ? 'cost per registration' : 'cost per visitor'} stays under the scale threshold.`, owner_id: tc.owner_id, campaign_id: tc.campaign_id, due_date: addDays(s.date, 3), priority: 'high', origin: 'recommendation' })
    flash('Planned budgets updated, decision logged and a task created.')
  }

  return (
    <div className="stack">
      <Card title="What to scale, change or stop" subtitle={`Rules compare each campaign's ${pre ? 'cost per registration' : 'cost per verified visitor'} with the blended figure, then check quality, opt-outs and trend. Change the thresholds and the verdicts update.`}
        actions={<div className="row gap small thresholds">
          <Field label="Scale if ≤ × blended"><input type="number" step="0.05" min={0.1} value={ws.settings.scale_ratio} onChange={e => updateSettings({ scale_ratio: Number(e.target.value) })} /></Field>
          <Field label="Stop if ≥ × blended"><input type="number" step="0.05" min={0.5} value={ws.settings.stop_ratio} onChange={e => updateSettings({ stop_ratio: Number(e.target.value) })} /></Field>
          <Field label="Stop if opt-out ≥"><input type="number" step="0.01" min={0} max={1} value={ws.settings.optout_stop_rate} onChange={e => updateSettings({ optout_stop_rate: Number(e.target.value) })} /></Field>
        </div>}>
        {msg && <p className="good small">{msg}</p>}
        <div className="groups">
          {GROUPS.map(g => {
            const items = dx.filter(d => d.verdict === g.v)
            return (
              <div key={g.v} className={`group g-${g.v}`}>
                <h4><Verdict v={g.v} /> {g.title} <span className="muted small">({items.length})</span></h4>
                <p className="small muted">{g.blurb}</p>
                {items.length ? items.map(d => {
                  const c = ds.campaigns.find(x => x.campaign_id === d.campaign_id)!
                  return (
                    <div key={d.campaign_id} className="rec">
                      <div className="rec-h"><strong>{d.campaign_name}</strong><span className="small">{inr(d.unit_cost)} · {d.unit_cost_ratio ? `${d.unit_cost_ratio.toFixed(2)}×` : ''}</span></div>
                      <ul className="small">{d.reasons.map((r, i) => <li key={i}>{r}</li>)}{d.bottleneck && <li>Bottleneck: {d.bottleneck.stage} {pct(d.bottleneck.campaign_rate)} vs {pct(d.bottleneck.overall_rate)}.</li>}</ul>
                      <div className="small"><strong>Next:</strong> {d.actions[0]}</div>
                      <div className="row gap wrap">
                        <button className="link" onClick={() => { const t = upsertTask({ title: `${d.campaign_name}: ${d.actions[0].replace(/\.$/, '').slice(0, 80)}`, description: d.reasons.join(' '), owner_id: c.owner_id, campaign_id: c.campaign_id, due_date: addDays(s.date, 7), priority: d.verdict === 'stop' ? 'high' : 'medium', origin: 'recommendation' }); flash(`Created ${t.id}`) }}>Create task</button>
                        {d.verdict === 'scale' && c.status !== 'scaling' && <button className="link" onClick={() => { upsertCampaign({ ...c, status: 'scaling' }); flash(`${c.campaign_name} marked scaling`) }}>Mark scaling</button>}
                        {d.verdict === 'stop' && c.status !== 'paused' && <button className="link" onClick={() => { upsertCampaign({ ...c, status: 'paused' }); flash(`${c.campaign_name} paused`) }}>Pause campaign</button>}
                        {d.verdict === 'change' && c.status !== 'changing' && <button className="link" onClick={() => { upsertCampaign({ ...c, status: 'changing' }); flash(`${c.campaign_name} marked changing`) }}>Mark changing</button>}
                      </div>
                    </div>
                  )
                }) : <Empty>None</Empty>}
              </div>
            )
          })}
        </div>
      </Card>

      <Card title="Budget reallocation simulator" subtitle="Estimate what moving money between campaigns does to visitors, with diminishing returns. A planning model, not proof — validate with a 1–2 week test.">
        <div className="row gap wrap sim-controls">
          <Field label="Move from"><select value={from} onChange={e => setFrom(e.target.value)}>{cm.map(m => <option key={m.campaign_id} value={m.campaign_id}>{m.campaign_name} ({inr(m.spend)})</option>)}</select></Field>
          <Field label="To"><select value={to} onChange={e => setTo(e.target.value)}>{cm.map(m => <option key={m.campaign_id} value={m.campaign_id}>{m.campaign_name}</option>)}</select></Field>
          <Field label={`Amount: ${inr(amount)}`}><input type="range" min={0} max={Math.max(1000, Math.round(fromSpend / 1000) * 1000)} step={1000} value={Math.min(amount, Math.max(1000, fromSpend))} onChange={e => setAmount(Number(e.target.value))} /></Field>
          <Field label="Elasticity" hint="0 = linear; higher = faster saturation"><input type="number" step="0.05" min={0} max={2} value={ws.settings.elasticity} onChange={e => updateSettings({ elasticity: Number(e.target.value) })} /></Field>
        </div>
        {sim && from !== to ? <>
          <div className="sim-result">
            <div className={`big ${sim.delta >= 0 ? 'good' : 'bad'}`}>{sim.delta >= 0 ? '+' : ''}{num(sim.delta, 0)} {sim.outcome}</div>
            <div className="small muted">{num(sim.total_before)} → {num(sim.total_after)} total · moving {inr(amount)} from {name(from)} to {name(to)}</div>
          </div>
          <table className="tbl compact">
            <thead><tr><th>Campaign</th><th className="r">Spend before</th><th className="r">after</th><th className="r">{sim.outcome} before</th><th className="r">after</th><th className="r">Δ</th></tr></thead>
            <tbody>{sim.rows.filter(r => r.spend_before !== r.spend_after).map(r => <tr key={r.campaign_id}><td>{r.campaign_name}</td><td className="r">{inr(r.spend_before)}</td><td className="r">{inr(r.spend_after)}</td><td className="r">{num(r.outcome_before)}</td><td className="r">{num(r.outcome_after)}</td><td className={`r ${r.delta >= 0 ? 'good' : 'bad'}`}>{r.delta >= 0 ? '+' : ''}{num(r.delta)}</td></tr>)}</tbody>
          </table>
          <ul className="small muted">{[...sim.assumptions, ...sim.warnings].map((a, i) => <li key={i}>{a}</li>)}</ul>
          <button className="primary" onClick={applySim} disabled={amount <= 0}>Apply to planned budgets + create task</button>
        </> : <Empty>Pick two different campaigns.</Empty>}
      </Card>

      <Card title="Decision & change log" subtitle="Every edit, import and confirmed AI action — the audit trail behind the numbers">
        {ws.decisions.length ? <ul className="log">{ws.decisions.slice(0, 60).map(d => <li key={d.id}><span className="muted small">{relTime(d.at)}</span> <span className={`actor ${d.actor.startsWith('ai') ? 'ai' : ''}`}>{d.actor}</span> {d.summary}</li>)}</ul> : <Empty>No changes yet. Edit a campaign, task or target and it will appear here.</Empty>}
      </Card>
    </div>
  )
}
