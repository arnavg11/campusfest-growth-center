import { useMemo } from 'react'
import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis, Legend } from 'recharts'
import { admissionsByHour, campaignMetrics, dailySeries, funnel, overview, UNATTRIBUTED } from '../analytics/engine'
import { alerts, diagnose } from '../analytics/rules'
import { inr, num, pct, shortDate, campaignColor } from '../lib/format'
import { useSnap } from '../lib/hooks'
import { Card, Stat, Verdict, Empty } from './ui'

const AX = { stroke: '#c2c2c2', tick: { fill: '#666', fontSize: 11 } }

export default function Overview({ onOpenCampaign }: { onOpenCampaign: (id: string) => void }) {
  const { s, campaignIds } = useSnap()
  const o = useMemo(() => overview(s), [s])
  const al = useMemo(() => alerts(s), [s])
  const series = useMemo(() => dailySeries(s), [s])
  const fn = useMemo(() => funnel(s), [s])
  const cm = useMemo(() => campaignMetrics(s), [s])
  const dx = useMemo(() => Object.fromEntries(diagnose(s).map(d => [d.campaign_id, d])), [s])
  const hours = useMemo(() => admissionsByHour(s), [s])
  const pre = s.phase === 'pre_event' || s.phase === 'pre_campaign'
  const tone = (v: number, g: number | null) => (!g ? undefined : v / g >= 1 ? 'good' : v / g >= 0.85 ? 'warn' : 'bad')

  return (
    <div className="grid">
      <div className="kpis">
        <Stat label="Unique verified visitors" value={num(o.visitors)} progress={o.visitors_goal ? o.visitors / o.visitors_goal : null} tone={tone(pre ? o.projection.visitors : o.visitors, o.visitors_goal)}
          sub={<>{o.visitors_goal ? `Goal ${num(o.visitors_goal)} · ${pct(o.visitors / o.visitors_goal)}` : 'No goal'}{pre && <><br />Projected {num(o.projection.visitors)} ({o.projection.visitors_goal_gap! >= 0 ? '+' : ''}{num(o.projection.visitors_goal_gap)})</>}{!pre && o.walkin_visitors > 0 && <><br />incl. {num(o.walkin_visitors)} walk-ins</>}</>} />
        <Stat label="Registrations (external people)" value={num(o.registrations)} progress={o.registration_goal ? o.registrations / o.registration_goal : null} tone={tone(pre ? o.projection.registrations : o.registrations, o.registration_goal)}
          sub={<>{o.registration_goal ? `Goal ${num(o.registration_goal)} · ${pct(o.registrations / o.registration_goal)}` : ''}<br />{num(o.active_confirmed)} confirmed · {num(o.cancelled)} cancelled · {num(o.waitlisted)} waitlisted</>} />
        <Stat label="Identified people" value={num(o.identified)} progress={o.identified_goal ? o.identified / o.identified_goal : null} tone={tone(o.identified, o.identified_goal)}
          sub={o.identified_goal ? `Goal ${num(o.identified_goal)} · ${pct(o.identified / o.identified_goal)}` : ''} />
        <Stat label="Marketing spend" value={inr(o.spend)} progress={o.budget ? o.spend / o.budget : null} tone={o.budget && o.spend > o.budget ? 'bad' : 'good'}
          sub={<>{o.budget ? `Budget ${inr(o.budget)} · ${inr(o.budget_remaining)} left` : 'No budget set'}{pre && <><br />Projected {inr(o.projection.spend)}</>}</>} />
        <Stat label={pre ? 'Cost per registration' : 'Cost per verified visitor'} value={inr(pre ? o.cost_per_registration : o.cost_per_visitor, 1)}
          sub={pre ? `Show-rate assumption ${pct(s.settings.show_rate_assumption)}` : <>Show rate {pct(o.show_rate, 1)} of registrants<br />{pct(o.confirmed_show_rate, 1)} of confirmed</>} />
      </div>

      <Card title="Alerts" className="span-2">
        {al.length ? <ul className="alerts">{al.map((a, i) => <li key={i} className={`al al-${a.level}`}><span className="al-icon" aria-hidden>{a.level === 'good' ? '✓' : a.level === 'critical' ? '!' : a.level === 'warning' ? '▲' : 'i'}</span><div><strong>{a.title}</strong><div className="small">{a.detail}</div></div></li>)}</ul> : <Empty>No alerts at this snapshot.</Empty>}
        {pre && <p className="small muted note">{o.projection.method} {o.projection.assumptions.join(' ')}</p>}
      </Card>

      <Card title="Registrations vs goal" subtitle="Cumulative distinct external registrants; dashed line = registration goal in force that day">
        <ResponsiveContainer width="100%" height={240}>
          <LineChart data={series} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
            <CartesianGrid stroke="#e7e7e7" vertical={false} />
            <XAxis dataKey="date" tickFormatter={shortDate} minTickGap={28} {...AX} />
            <YAxis {...AX} width={44} />
            <Tooltip labelFormatter={l => shortDate(String(l))} formatter={(v: any, n: any) => [num(v), n]} />
            <Legend wrapperStyle={{ fontSize: 12 }} />
            <Line isAnimationActive={false} name="Registrations" dataKey="cum_registrations" stroke="#257de0" strokeWidth={2} dot={false} />
            <Line isAnimationActive={false} name="Registration goal" dataKey="registration_goal" stroke="#666" strokeDasharray="5 4" strokeWidth={1.5} dot={false} type="stepAfter" />
          </LineChart>
        </ResponsiveContainer>
      </Card>

      <Card title="Spend vs budget" subtitle="Cumulative net posted spend; dashed = approved budget in force">
        <ResponsiveContainer width="100%" height={240}>
          <LineChart data={series} margin={{ top: 8, right: 12, left: 8, bottom: 0 }}>
            <CartesianGrid stroke="#e7e7e7" vertical={false} />
            <XAxis dataKey="date" tickFormatter={shortDate} minTickGap={28} {...AX} />
            <YAxis {...AX} width={56} tickFormatter={v => `₹${Math.round(v / 1000)}k`} />
            <Tooltip labelFormatter={l => shortDate(String(l))} formatter={(v: any, n: any) => [inr(v), n]} />
            <Legend wrapperStyle={{ fontSize: 12 }} />
            <Line isAnimationActive={false} name="Spend" dataKey="cum_spend" stroke="#f47230" strokeWidth={2} dot={false} />
            <Line isAnimationActive={false} name="Budget" dataKey="budget" stroke="#666" strokeDasharray="5 4" strokeWidth={1.5} dot={false} type="stepAfter" />
          </LineChart>
        </ResponsiveContainer>
      </Card>

      <Card title="Growth funnel" subtitle="Anonymous platform counts (grey) are events, not people; identified stages are distinct external people">
        <div className="funnel">
          {fn.map((f, i) => {
            const max = fn[0].value || 1
            const idStart = fn.findIndex(x => x.kind === 'identified')
            const w = f.kind === 'anonymous' ? (f.value / max) * 100 : (f.value / (fn[idStart].value || 1)) * 100
            return (
              <div key={f.key} className="f-row">
                <div className="f-label">{f.label}{f.note && <span className="muted small"> · {f.note}</span>}</div>
                <div className="f-track"><span className={`f-bar ${f.kind}`} style={{ width: `${Math.max(1.5, w)}%` }} /></div>
                <div className="f-val">{num(f.value)}</div>
                <div className="f-conv muted small">{i > 0 && f.conv_from_prev !== null ? pct(f.conv_from_prev, f.conv_from_prev < 0.1 ? 1 : 0) : ''}</div>
              </div>
            )
          })}
        </div>
        <p className="small muted">Bars are scaled within each group (anonymous vs identified). Conversion % is from the previous stage.</p>
      </Card>

      <Card title="Campaign scoreboard" subtitle={`Verdicts use ${pre ? 'cost per registration' : 'cost per verified visitor'} vs blended, plus quality and opt-outs`}>
        <table className="tbl compact">
          <thead><tr><th>Campaign</th><th className="r">Spend</th><th className="r">Regs</th><th className="r">{pre ? 'Confirmed' : 'Visitors'}</th><th className="r">{pre ? 'Cost/reg' : 'Cost/visitor'}</th><th>Verdict</th></tr></thead>
          <tbody>
            {cm.map(m => (
              <tr key={m.campaign_id} className={m.campaign_id === UNATTRIBUTED ? 'muted' : 'click'} onClick={() => m.campaign_id !== UNATTRIBUTED && onOpenCampaign(m.campaign_id)}>
                <td><span className="dot" style={{ background: campaignColor(campaignIds, m.campaign_id) }} />{m.campaign_name}</td>
                <td className="r">{inr(m.spend)}</td><td className="r">{num(m.registrations)}</td>
                <td className="r">{num(pre ? m.active_confirmed : m.visitors)}</td>
                <td className="r">{inr(pre ? m.cost_per_registration : m.cost_per_visitor)}</td>
                <td>{dx[m.campaign_id] ? <Verdict v={dx[m.campaign_id].verdict} /> : <span className="muted small">n/a</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      <Card title="Unit cost by campaign" subtitle={`${pre ? 'Cost per registration' : 'Cost per verified visitor'} — the number the scale/stop rules use`}>
        <CostChart data={cm.filter(m => m.campaign_id !== UNATTRIBUTED).map(m => ({ id: m.campaign_id, name: m.campaign_name, v: pre ? m.cost_per_registration : m.cost_per_visitor }))} ids={campaignIds} blended={Object.values(dx)[0]?.blended_unit_cost ?? null} />
      </Card>

      <Card title="Gate load: verified admissions per hour" subtitle="All admission events of external people (repeat entries included) — the constraint for scaling attendance">
        {hours.length ? (
          <ResponsiveContainer width="100%" height={220}>
            <BarChart data={hours} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
              <CartesianGrid stroke="#e7e7e7" vertical={false} />
              <XAxis dataKey="hour" tickFormatter={h => String(h).slice(5).replace('-', '/')} minTickGap={18} {...AX} />
              <YAxis {...AX} width={40} />
              <Tooltip formatter={(v: any) => [num(v), 'Admissions']} />
              <Bar isAnimationActive={false} dataKey="admissions" fill="#257de0" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        ) : <Empty>No admissions yet at this snapshot. Event starts {shortDate(s.eventStartDate)}.</Empty>}
      </Card>

      <Card title="How these numbers are computed" className="span-2">
        <ul className="small notes">{o.data_notes.map((n, i) => <li key={i}>{n}</li>)}</ul>
      </Card>
    </div>
  )
}

export function CostChart({ data, ids, blended }: { data: { id: string; name: string; v: number | null }[]; ids: string[]; blended: number | null }) {
  const rows = data.filter(d => d.v !== null).sort((a, b) => (a.v ?? 0) - (b.v ?? 0))
  if (!rows.length) return <Empty>No cost data yet.</Empty>
  const max = Math.max(...rows.map(r => r.v ?? 0), blended ?? 0)
  return (
    <div className="hbars">
      {rows.map(r => (
        <div key={r.id} className="hb-row" title={`${r.name}: ${inr(r.v, 1)}`}>
          <div className="hb-label">{r.name}</div>
          <div className="hb-track">
            <span className="hb-bar" style={{ width: `${((r.v ?? 0) / max) * 100}%`, background: campaignColor(ids, r.id) }} />
            {blended && <span className="hb-ref" style={{ left: `${(blended / max) * 100}%` }} />}
          </div>
          <div className="hb-val">{inr(r.v)}</div>
        </div>
      ))}
      {blended && <div className="small muted">Dashed line = blended across campaigns ({inr(blended, 1)}; excludes unattributed walk-ins, which have no spend).</div>}
    </div>
  )
}

