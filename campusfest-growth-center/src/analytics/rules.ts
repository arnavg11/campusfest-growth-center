// Decision rules: scale / change / stop flags, bottlenecks, alerts and the budget reallocation simulator.
// Thresholds live in Settings so the team (or a reviewer) can change constraints and see decisions update.
import { campaignMetrics, overview, UNATTRIBUTED, type CampaignMetrics, type Snapshot } from './engine'

export type Verdict = 'scale' | 'change' | 'stop' | 'watch'

export interface Diagnosis {
  campaign_id: string
  campaign_name: string
  verdict: Verdict
  unit: 'cost_per_visitor' | 'cost_per_registration'
  unit_cost: number | null
  blended_unit_cost: number | null
  unit_cost_ratio: number | null
  quality_metric: 'show_rate' | 'confirmed_rate'
  quality: number | null
  blended_quality: number | null
  optout_rate: number | null
  trend_7d: number | null // registrations last 7d vs previous 7d (relative change)
  bottleneck: { stage: string; campaign_rate: number; overall_rate: number; gap_pct: number } | null
  reasons: string[]
  actions: string[]
}

const pct = (x: number | null | undefined, d = 0) => (x === null || x === undefined ? 'n/a' : `${(x * 100).toFixed(d)}%`)
const inr = (x: number | null | undefined) => (x === null || x === undefined ? 'n/a' : `₹${Math.round(x).toLocaleString('en-IN')}`)

export function diagnose(s: Snapshot): Diagnosis[] {
  const ms = campaignMetrics(s).filter(m => m.campaign_id !== UNATTRIBUTED)
  const pre = s.phase === 'pre_event' || s.phase === 'pre_campaign'
  const unitOf = (m: CampaignMetrics) => (pre ? m.cost_per_registration : m.cost_per_visitor)
  const qualOf = (m: CampaignMetrics) => (pre ? m.registered_to_active : m.show_rate)
  const totSpend = ms.reduce((a, m) => a + m.spend, 0)
  const totUnits = ms.reduce((a, m) => a + (pre ? m.registrations : m.visitors), 0)
  const totRegs = ms.reduce((a, m) => a + m.registrations, 0)
  const blended = totUnits ? totSpend / totUnits : null
  const blendedQ = totRegs ? ms.reduce((a, m) => a + (pre ? m.active_confirmed : m.visitors), 0) / totRegs : null
  // overall stage rates for bottleneck detection
  const sum = (k: keyof CampaignMetrics) => ms.reduce((a, m) => a + ((m[k] as number) || 0), 0)
  const overall = {
    'click → identified': sum('identified') / Math.max(1, sum('clicks')),
    'identified → registered': sum('registrations') / Math.max(1, sum('identified')),
    'registered → confirmed': sum('active_confirmed') / Math.max(1, sum('registrations')),
    ...(pre ? {} : { 'registered → attended': sum('visitors') / Math.max(1, sum('registrations')) }),
  } as Record<string, number>
  const st = s.settings
  return ms.map(m => {
    const unit = unitOf(m); const q = qualOf(m)
    const ratio = unit !== null && blended ? unit / blended : null
    const trend = m.registrations_prev7 ? (m.registrations_last7 - m.registrations_prev7) / m.registrations_prev7 : null
    const rates: Record<string, number | null> = {
      'click → identified': m.click_to_identified, 'identified → registered': m.identified_to_registered,
      'registered → confirmed': m.registered_to_active, ...(pre ? {} : { 'registered → attended': m.show_rate }),
    }
    let bottleneck: Diagnosis['bottleneck'] = null
    for (const [stage, r] of Object.entries(rates)) {
      if (r === null || !overall[stage]) continue
      const gap = r / overall[stage] - 1
      if (gap < -0.05 && (!bottleneck || gap < bottleneck.gap_pct)) bottleneck = { stage, campaign_rate: r, overall_rate: overall[stage], gap_pct: gap }
    }
    const reasons: string[] = []; const actions: string[] = []
    let verdict: Verdict
    const unitLabel = pre ? 'cost per registration' : 'cost per verified visitor'
    if (m.registrations < st.min_volume || ratio === null) {
      verdict = 'watch'
      reasons.push(m.spend === 0 && m.registrations === 0 ? 'No spend or registrations yet at this snapshot.' : `Only ${m.registrations} registrations — below the ${st.min_volume} minimum needed to judge.`)
      actions.push('Keep collecting data; review again next week.')
    } else if (ratio >= st.stop_ratio || (m.optout_rate ?? 0) >= st.optout_stop_rate) {
      verdict = 'stop'
      if (ratio >= st.stop_ratio) reasons.push(`${unitLabel} ${inr(unit)} is ${ratio.toFixed(2)}× the blended ${inr(blended)} (stop/cut threshold ${st.stop_ratio}×).`)
      if ((m.optout_rate ?? 0) >= st.optout_stop_rate) reasons.push(`Opt-out rate ${pct(m.optout_rate, 1)} of identified people ≥ ${pct(st.optout_stop_rate)} limit.`)
      actions.push(`Cut budget to a test floor and move the freed spend to the lowest-${pre ? 'CPR' : 'CPV'} campaign with headroom.`)
      if (bottleneck) actions.push(`If kept, fix the ${bottleneck.stage} step (${pct(bottleneck.campaign_rate)} vs ${pct(bottleneck.overall_rate)} overall).`)
    } else if (ratio <= st.scale_ratio && (q ?? 0) >= (blendedQ ?? 0) - 0.05 && (trend === null || trend > -0.3 || !pre)) {
      verdict = 'scale'
      reasons.push(`${unitLabel} ${inr(unit)} is ${ratio.toFixed(2)}× blended ${inr(blended)} (scale threshold ≤ ${st.scale_ratio}×).`)
      reasons.push(`${pre ? 'Confirmed rate' : 'Show rate'} ${pct(q)} vs ${pct(blendedQ)} blended.`)
      actions.push('Increase budget in steps of ~20% while weekly unit cost stays under the scale threshold.')
    } else {
      verdict = 'change'
      reasons.push(`${unitLabel} ${inr(unit)} is ${ratio.toFixed(2)}× blended ${inr(blended)} — between scale (${st.scale_ratio}×) and stop (${st.stop_ratio}×).`)
      if (q !== null && blendedQ !== null && q < blendedQ - 0.05) reasons.push(`${pre ? 'Confirmed rate' : 'Show rate'} ${pct(q)} lags blended ${pct(blendedQ)}.`)
      actions.push(bottleneck ? `Fix the ${bottleneck.stage} step first (${pct(bottleneck.campaign_rate)} vs ${pct(bottleneck.overall_rate)} overall).` : 'Test a new offer/creative; hold budget flat.')
    }
    if (trend !== null && pre) reasons.push(`Registrations last 7 days: ${m.registrations_last7} vs ${m.registrations_prev7} the week before (${trend >= 0 ? '+' : ''}${pct(trend)}).`)
    if (m.budget_used !== null && m.budget_used > 1) reasons.push(`Spend ${inr(m.spend)} exceeds the planned budget ${inr(m.planned_budget_inr)}.`)
    return {
      campaign_id: m.campaign_id, campaign_name: m.campaign_name, verdict,
      unit: pre ? 'cost_per_registration' : 'cost_per_visitor', unit_cost: unit, blended_unit_cost: blended, unit_cost_ratio: ratio,
      quality_metric: pre ? 'confirmed_rate' : 'show_rate', quality: q, blended_quality: blendedQ,
      optout_rate: m.optout_rate, trend_7d: trend, bottleneck, reasons, actions,
    }
  })
}

export interface Alert { level: 'critical' | 'warning' | 'info' | 'good'; title: string; detail: string }

export function alerts(s: Snapshot): Alert[] {
  const o = overview(s); const out: Alert[] = []
  if (o.budget !== null) {
    if (o.spend > o.budget) out.push({ level: 'critical', title: 'Over budget', detail: `Spend ₹${o.spend.toLocaleString('en-IN')} exceeds the approved ₹${o.budget.toLocaleString('en-IN')} (${o.target_version}).` })
    else if (o.projection.spend > o.budget) out.push({ level: 'warning', title: 'Projected to exceed budget', detail: `At the current run-rate spend reaches ₹${o.projection.spend.toLocaleString('en-IN')} vs ₹${o.budget.toLocaleString('en-IN')} budget.` })
  }
  const goal = o.visitors_goal
  if (goal) {
    const gap = o.projection.visitors_goal_gap ?? 0
    if (s.phase === 'post_event') out.push({ level: gap >= 0 ? 'good' : 'warning', title: gap >= 0 ? 'Visitor goal met' : 'Visitor goal missed', detail: `${o.visitors.toLocaleString('en-IN')} unique verified visitors vs goal ${goal.toLocaleString('en-IN')} (${gap >= 0 ? '+' : ''}${gap}).` })
    else if (s.phase === 'pre_event') out.push({ level: gap >= 0 ? 'good' : gap > -0.1 * goal ? 'warning' : 'critical', title: gap >= 0 ? 'On track for visitor goal' : 'Visitor goal at risk', detail: `Projected ${o.projection.visitors.toLocaleString('en-IN')} vs goal ${goal.toLocaleString('en-IN')}. ${o.projection.required_daily_registrations !== null ? `Need ${o.projection.required_daily_registrations.toFixed(1)} registrations/day vs ${o.projection.current_daily_registrations.toFixed(1)} now.` : ''}` })
  }
  if (o.waitlisted > 0) out.push({ level: 'warning', title: `${o.waitlisted} registrants stuck on waitlist`, detail: s.phase === 'post_event' ? 'Waitlisted registrants did not convert to visitors — auto-promote waitlists next edition.' : 'Promote or release waitlisted registrants before event week.' })
  const stops = diagnose(s).filter(d => d.verdict === 'stop')
  if (stops.length) out.push({ level: 'warning', title: `${stops.length} campaign(s) flagged stop/cut`, detail: stops.map(d => d.campaign_name).join(', ') })
  return out
}

// ---------- reallocation simulator ----------
export interface Move { from: string; to: string; amount: number }
export interface SimResult {
  rows: { campaign_id: string; campaign_name: string; spend_before: number; spend_after: number; outcome_before: number; outcome_after: number; delta: number }[]
  outcome: 'verified visitors' | 'projected visitors'
  total_before: number; total_after: number; delta: number
  assumptions: string[]
  warnings: string[]
}

/**
 * Constant-elasticity response: outcome V = k * S^(1/(1+e)). Doubling spend multiplies outcomes by 2^(1/(1+e)).
 * With e = 0.3 that is ×1.70, i.e. cost per extra visitor rises as a channel scales.
 */
export function simulate(s: Snapshot, moves: Move[]): SimResult {
  const ms = campaignMetrics(s).filter(m => m.campaign_id !== UNATTRIBUTED)
  const pre = s.phase === 'pre_event' || s.phase === 'pre_campaign'
  const e = s.settings.elasticity
  const outcomeOf = (m: CampaignMetrics) => (pre ? m.registrations * s.settings.show_rate_assumption : m.visitors)
  const spend = new Map(ms.map(m => [m.campaign_id, m.spend]))
  const warnings: string[] = []
  for (const mv of moves) {
    const f = spend.get(mv.from) ?? 0
    const amt = Math.min(mv.amount, f)
    if (amt < mv.amount) warnings.push(`Only ₹${Math.round(f).toLocaleString('en-IN')} available to move from ${mv.from}; capped.`)
    spend.set(mv.from, f - amt); spend.set(mv.to, (spend.get(mv.to) ?? 0) + amt)
  }
  const rows = ms.map(m => {
    const v0 = outcomeOf(m); const s0 = m.spend; const s1 = spend.get(m.campaign_id) ?? 0
    let v1 = v0
    if (s1 !== s0) {
      if (s0 <= 0 || v0 <= 0) { warnings.push(`${m.campaign_name}: no spend/outcome history, so its response can't be estimated (kept unchanged).`); v1 = v0 }
      else v1 = v0 * Math.pow(Math.max(s1, 0) / s0, 1 / (1 + e))
    }
    return { campaign_id: m.campaign_id, campaign_name: m.campaign_name, spend_before: s0, spend_after: s1, outcome_before: v0, outcome_after: v1, delta: v1 - v0 }
  })
  const tb = rows.reduce((a, r) => a + r.outcome_before, 0), ta = rows.reduce((a, r) => a + r.outcome_after, 0)
  return {
    rows, outcome: pre ? 'projected visitors' : 'verified visitors', total_before: tb, total_after: ta, delta: ta - tb,
    assumptions: [
      `Diminishing returns: outcome ∝ spend^(1/(1+${e})) per campaign, so the next rupee in a channel buys less than the average rupee did.`,
      pre ? `Pre-event outcome = registrations × ${(s.settings.show_rate_assumption * 100).toFixed(0)}% assumed show rate.` : 'Post-event outcome = attributed unique verified visitors (a what-if for next edition, not a counterfactual).',
      'Attribution is observational; true incrementality would need a holdout test.',
    ],
    warnings,
  }
}
