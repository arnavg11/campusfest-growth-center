import { describe, expect, it } from 'vitest'
import { campaignMetrics, overview, snapshot, funnel, dailySeries, admissionsByHour } from '../src/analytics/engine'
import { diagnose, simulate, alerts } from '../src/analytics/rules'
import { runQuery } from '../src/analytics/query'
import { loadSeed } from './helpers'

const { ds, settings } = loadSeed()

describe('final snapshot (20 Apr 2025) matches independent pandas computation', () => {
  const s = snapshot(ds, settings)
  const o = overview(s)
  it('headline numbers', () => {
    expect(s.date).toBe('2025-04-20')
    expect(o.identified).toBe(3625)
    expect(o.registrations).toBe(2800)
    expect(o.visitors).toBe(2050)
    expect(o.walkin_visitors).toBe(125)
    expect(o.spend).toBe(274000)
    expect(o.budget).toBe(300000)
    expect(o.registration_goal).toBe(3200)
    expect(o.visitors_goal).toBe(2200)
    expect(o.identified_goal).toBe(3600)
    expect([o.active_confirmed, o.cancelled, o.waitlisted, o.interested_pending]).toEqual([2500, 183, 88, 29])
    expect(o.confirmed_show_rate).toBeCloseTo(0.77, 2)
    expect(o.visitors_by_day).toEqual({ '2025-04-12': 1430, '2025-04-13': 620 })
    expect(s.excluded.deniedOrPendingEvents).toBe(80)
    expect(s.excluded.nonExternalAdmissions).toBe(40)
    expect(s.excluded.duplicateRowsRemoved).toBe(26)
  })
  it('per-campaign funnel', () => {
    const m = Object.fromEntries(campaignMetrics(s).map(x => [x.campaign_id, x]))
    const exp: Record<string, [number, number, number, number]> = { // identified, registered, visitors, spend
      C01: [600, 520, 390, 42000], C02: [960, 680, 340, 93000], C03: [490, 350, 175, 59000], C04: [500, 450, 385, 31000],
      C05: [410, 350, 275, 19000], C06: [290, 250, 195, 14000], C07: [250, 200, 165, 16000],
    }
    for (const [id, [i, r, v, sp]] of Object.entries(exp)) expect([m[id].identified, m[id].registrations, m[id].visitors, m[id].spend]).toEqual([i, r, v, sp])
    expect(m.__unattributed__.visitors).toBe(125)
    expect(m.C02.opted_out).toBe(117)
    expect(m.C05.cost_per_visitor).toBeCloseTo(69.09, 1)
  })
  it('funnel stages and series are consistent', () => {
    const f = funnel(s)
    expect(f.find(x => x.key === 'visitors')!.value).toBe(2050)
    const pts = dailySeries(s)
    expect(pts.at(-1)!.cum_registrations).toBe(2800)
    expect(pts.at(-1)!.cum_spend).toBe(274000)
    expect(pts.at(-1)!.cum_visitors).toBe(2050)
    expect(Math.max(...admissionsByHour(s).map(h => h.admissions))).toBe(400)
  })
  it('diagnosis flags the expensive channels', () => {
    const d = Object.fromEntries(diagnose(s).map(x => [x.campaign_id, x.verdict]))
    expect(d.C03).toBe('stop')
    expect(d.C02).toBe('stop')
    expect(d.C05).toBe('scale')
    expect(d.C04).toBe('scale')
  })
  it('simulator moves budget with diminishing returns', () => {
    const r = simulate(s, [{ from: 'C03', to: 'C04', amount: 20000 }])
    expect(r.delta).toBeGreaterThan(0)
    const c4 = r.rows.find(x => x.campaign_id === 'C04')!
    expect(c4.outcome_after).toBeCloseTo(385 * Math.pow(51000 / 31000, 1 / 1.3), 6)
  })
  it('query engine', () => {
    const q = runQuery(s, { table: 'interactions', filters: [{ field: 'event_type', op: 'eq', value: 'opted_out' }], group_by: ['campaign_name'], metrics: ['count_distinct:person_id'] })
    expect(q.rows.find(r => r.campaign_name === 'Paid Social')!['count_distinct:person_id']).toBe(117)
    const v = runQuery(s, { table: 'visitors', group_by: ['date'], metrics: ['count'] })
    expect(v.rows).toEqual([{ date: '2025-04-12', count: 1430 }, { date: '2025-04-13', count: 620 }])
    expect(() => runQuery(s, { table: 'people', filters: [{ field: 'gender', op: 'eq', value: 'f' }] })).toThrow(/Unknown field/)
    expect(alerts(s).length).toBeGreaterThan(0)
  })
})

describe('mid-campaign snapshot (14 Mar 2025) has no future leakage', () => {
  const s = snapshot(ds, { ...settings, snapshot_date: '2025-03-14' })
  const o = overview(s)
  it('matches pandas', () => {
    expect(s.phase).toBe('pre_event')
    expect(o.identified).toBe(2329)
    expect(o.registrations).toBe(1506)
    expect([o.active_confirmed, o.cancelled, o.interested_pending, o.waitlisted]).toEqual([1255, 106, 97, 48])
    expect(o.spend).toBe(189575)
    expect(o.visitors).toBe(0)
    expect(o.budget).toBe(240000) // revised plan only takes effect 15 Mar
    expect(o.registration_goal).toBe(2800)
    const m = Object.fromEntries(campaignMetrics(s).map(x => [x.campaign_id, x]))
    expect(m.C02.registrations).toBe(541)
    expect(m.C02.spend).toBe(67200)
    expect(o.projection.registrations).toBeGreaterThan(o.registrations)
  })
})
