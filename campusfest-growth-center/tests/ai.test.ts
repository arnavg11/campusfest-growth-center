import { beforeAll, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { decodeCore } from '../src/data/codec'
import { newWorkspace } from '../src/data/defaults'
import { hydrate, store, upsertDaily, updateSettings, upsertTarget } from '../src/data/store'
import { applyPending, declarations, executeTool, systemPrompt } from '../src/ai/tools'
import { runTurn, type LLMCall } from '../src/ai/agent'
import { calculate } from '../src/ai/calc'

beforeAll(() => {
  const raw = JSON.parse(readFileSync(new URL('../public/seed.json', import.meta.url), 'utf8'))
  const core = decodeCore(raw.core)
  hydrate(core, newWorkspace(raw.editable, { event: core.event, daily: raw.editable.daily }))
})

describe('tool declarations are valid for Gemini', () => {
  it('uses only supported schema keys', () => {
    const allowed = new Set(['type', 'properties', 'required', 'description', 'enum', 'items'])
    const walk = (o: any) => { for (const [k, v] of Object.entries(o)) { if (!allowed.has(k) && !(o.type === 'object' && k === 'properties')) throw new Error(`bad key ${k}`); if (k === 'properties') for (const p of Object.values(v as object)) walk(p); else if (k === 'items') walk(v) } }
    for (const d of declarations) { expect(d.name).toMatch(/^[a-z_]+$/); walk(d.parameters) }
    expect(JSON.stringify(declarations).length).toBeLessThan(20000)
  })
})

describe('tools answer from live data', () => {
  it('overview + campaign metrics', () => {
    const o = executeTool('get_overview', {}) as any
    expect([o.visitors, o.registrations, o.spend, o.visitors_goal]).toEqual([2050, 2800, 274000, 2200])
    const c = executeTool('get_campaign_metrics', { campaign_ids: ['C02'] }) as any
    expect(c.campaigns[0].cost_per_visitor).toBeCloseTo(273.5294, 3)
    expect(c.campaigns[0].verdict).toBe('stop')
    expect((executeTool('get_campaign_metrics', { campaign_ids: ['C99'] }) as any).error).toMatch(/Valid IDs/)
  })
  it('snapshot override and out-of-range note', () => {
    const o = executeTool('get_overview', { snapshot_date: '2025-03-14' }) as any
    expect(o.registrations).toBe(1506); expect(o.visitors).toBe(0)
    expect((executeTool('get_overview', { snapshot_date: '2026-01-01' }) as any).note).toMatch(/outside the data coverage/)
  })
  it('query, compare, simulate, calculate, coverage', () => {
    const q = executeTool('query_data', { table: 'checkins', filters: [{ field: 'counts_as_visit', op: 'eq', value: 'false' }], group_by: ['result', 'person_type'] }) as any
    expect(q.rows.reduce((a: number, r: any) => a + r.count, 0)).toBe(120)
    const cmp = executeTool('compare_snapshots', { date_a: '2025-03-01', date_b: '2025-04-01' }) as any
    expect(cmp.headline.registrations.change).toBeGreaterThan(0)
    const sim = executeTool('simulate_reallocation', { moves: [{ from: 'C03', to: 'C05', amount: 20000 }] }) as any
    expect(sim.delta).toBeGreaterThan(0)
    expect((executeTool('calculate', { expression: '(93000-25000)/340' }) as any).result).toBeCloseTo(200, 6)
    expect((executeTool('calculate', { expression: '2^(1/1.3)' }) as any).result).toBeCloseTo(1.7044, 3)
    expect((executeTool('calculate', { expression: 'import("fs")' }) as any).error).toBeTruthy()
    const cov = executeTool('get_data_coverage', {}) as any
    expect(cov.not_in_data.join(' ')).toMatch(/gender/)
    expect((executeTool('query_data', { table: 'people', filters: [{ field: 'gender', op: 'eq', value: 'female' }] }) as any).error).toMatch(/Unknown field/)
  })
  it('reflects data edits immediately (changed data)', () => {
    upsertDaily({ activity_id: 'APP-TEST-1', campaign_id: 'C02', activity_date: '2025-04-10', impressions: 0, clicks: 0, reported_reach: 0, landing_page_sessions: 0, registration_starts: 0, marketing_spend_inr: 50000, platform: 'manual', owner_id: 'T04', source: 'app' })
    const o = executeTool('get_overview', {}) as any
    expect(o.spend).toBe(324000)
    expect(o.alerts.some((a: any) => a.title === 'Over budget')).toBe(true)
    upsertTarget({ effective_at: Date.UTC(2025, 3, 1), identified_external_people_goal: 4000, registration_goal: 3500, unique_external_visitors_goal: 2500, marketing_budget_inr: 400000, target_version: 'Test plan', source: 'app' })
    const o2 = executeTool('get_overview', {}) as any
    expect([o2.visitors_goal, o2.budget, o2.target_version]).toEqual([2500, 400000, 'Test plan'])
    expect((executeTool('get_recommendations', {}) as any).diagnoses.find((d: any) => d.campaign_id === 'C03').verdict).toBe('stop')
    updateSettings({ stop_ratio: 3, optout_stop_rate: 0.5 })
    expect((executeTool('get_recommendations', {}) as any).diagnoses.find((d: any) => d.campaign_id === 'C03').verdict).not.toBe('stop')
  })
  it('write actions need confirmation', () => {
    const before = store.get().ws!.tasks.length
    const p = executeTool('propose_task', { title: 'Pause creator posts', description: 'test', owner_id: 'T05', campaign_id: 'C03', due_date: '2025-04-27', priority: 'high' }) as any
    expect(p.status).toBe('awaiting_user_confirmation')
    expect(store.get().ws!.tasks.length).toBe(before)
    expect((executeTool('propose_task', { title: 'x', description: 'x', owner_id: 'NOPE', due_date: '2025-04-27', priority: 'low' }) as any).error).toMatch(/Unknown owner/)
    const res = applyPending(p.action_id)
    expect(res).toMatch(/Created task T-\d+/)
    expect(store.get().ws!.tasks.length).toBe(before + 1)
    expect(store.get().ws!.tasks[0].origin).toBe('ai_copilot')
    const rb = executeTool('propose_budget_reallocation', { from: 'C02', to: 'C04', amount: 20000, rationale: 'cheaper visitors' }) as any
    applyPending(rb.action_id)
    const camps = store.get().ds!.campaigns
    expect(camps.find(c => c.campaign_id === 'C04')!.planned_budget_inr).toBe(51000)
    expect(store.get().ws!.decisions.some(d => d.kind === 'budget_reallocated')).toBe(true)
  })
  it('system prompt carries live context and rules', () => {
    const sp = systemPrompt()
    expect(sp).toMatch(/C02=Paid Social/); expect(sp).toMatch(/Never state a number from memory/)
  })
})

describe('agent loop', () => {
  it('executes function calls and returns grounded text', async () => {
    const seen: any[] = []
    const llm: LLMCall = async (body) => {
      seen.push(body)
      const last = (body.contents as any[]).at(-1)
      const fr = last.parts.find((p: any) => p.functionResponse)
      if (!fr) return { json: { candidates: [{ content: { role: 'model', parts: [{ functionCall: { name: 'get_campaign_metrics', args: { campaign_ids: ['C05'] }, id: 'call1' }, thoughtSignature: 'sig' }] } }] }, model: 'mock' }
      const c = fr.functionResponse.response.campaigns[0]
      return { json: { candidates: [{ content: { role: 'model', parts: [{ text: `Referrals CPV is ₹${Math.round(c.cost_per_visitor)}.` }] } }] }, model: 'mock' }
    }
    const r = await runTurn([], 'What is the referral CPV?', { llm })
    expect(r.text).toBe('Referrals CPV is ₹69.')
    expect(r.tools[0].name).toBe('get_campaign_metrics')
    // thought signature and call id are passed back verbatim
    expect(JSON.stringify(seen[1].contents)).toContain('"thoughtSignature":"sig"')
    expect(seen[1].contents.at(-1).parts[0].functionResponse.id).toBe('call1')
    expect(seen[0].tools[0].functionDeclarations.length).toBe(declarations.length)
  })
})

describe('calculator', () => {
  it('handles precedence, functions, percent', () => {
    expect(calculate('1+2*3')).toBe(7); expect(calculate('round(274000/2050, 1)')).toBe(133.7)
    expect(calculate('15% * 3625')).toBeCloseTo(543.75); expect(calculate('max(1, 2, -3)')).toBe(2)
    expect(() => calculate('1/0')).toThrow()
  })
})
