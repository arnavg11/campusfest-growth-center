import { useMemo, useRef, useState } from 'react'
import { campaignMetrics, cutoffOf } from '../analytics/engine'
import { TABLE_DOCS } from '../analytics/query'
import { buildDataset, msToISTDate, parseCSV, resolverFrom } from '../data/parse'
import { deleteTarget, importDataset, reloadFromStorage, resetToOriginal, updateSettings, upsertTarget, useStore } from '../data/store'
import type { Target } from '../data/types'
import { inr, num, relTime } from '../lib/format'
import { useSnap } from '../lib/hooks'
import { Badge, Card, Field, Modal } from './ui'

function download(name: string, text: string, type = 'application/json') {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}

export default function DataPanel() {
  const { ds, ws, s } = useSnap()
  const storage = useStore(x => x.storage)
  const coreIsOriginal = useStore(x => x.coreIsOriginal)
  const lastSavedAt = useStore(x => x.lastSavedAt)
  const [tEdit, setTEdit] = useState<{ t: Target; i?: number } | null>(null)
  const [importMsg, setImportMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const st = ws.settings

  const onFiles = async (files: FileList | null) => {
    if (!files?.length) return
    setBusy(true); setImportMsg(null)
    try {
      const sheets: Record<string, any[][]> = {}
      for (const f of Array.from(files)) {
        if (/\.xlsx$/i.test(f.name)) {
          const { default: readXlsxFile, readSheetNames } = await import('read-excel-file')
          for (const n of await readSheetNames(f)) sheets[n] = await readXlsxFile(f, { sheet: n })
        } else if (/\.csv$/i.test(f.name)) sheets[f.name] = parseCSV(await f.text())
        else throw new Error(`Unsupported file ${f.name} (use .xlsx or .csv)`)
      }
      const label = Array.from(files).map(f => f.name).join(', ')
      const d = buildDataset(resolverFrom(sheets), `Imported: ${label}`)
      await importDataset(d)
      setImportMsg({ ok: true, text: `Imported ${label}: ${num(d.people.length)} people, ${num(d.registrations.length)} registrations, ${num(d.checkins.length)} check-ins, ${d.campaigns.length} campaigns. Duplicates removed: ${d.import_stats.reduce((a, x) => a + x.duplicate_ids_removed, 0)}.` })
    } catch (e) { setImportMsg({ ok: false, text: (e as Error).message }) }
    finally { setBusy(false); if (fileRef.current) fileRef.current.value = '' }
  }

  const exportMetrics = () => {
    const ms = campaignMetrics(s)
    const cols = Object.keys(ms[0] ?? {}) as (keyof typeof ms[0])[]
    const csv = [cols.join(','), ...ms.map(m => cols.map(c => JSON.stringify(m[c] ?? '')).join(','))].join('\n')
    download(`campaign_metrics_${s.date}.csv`, csv, 'text/csv')
  }

  const counts = useMemo(() => [
    ['People', ds.people.length], ['Interactions', ds.interactions.length], ['Registrations', ds.registrations.length],
    ['Registration history', ds.history.length], ['Check-ins', ds.checkins.length], ['Daily marketing', ds.daily.length],
    ['Campaigns', ds.campaigns.length], ['Target versions', ds.targets.length], ['Tasks', ws.tasks.length],
  ], [ds, ws.tasks.length])

  return (
    <div className="stack">
      <Card title="Targets & approved budget" subtitle="Each version takes effect at its timestamp; the dashboard uses the latest version in force at the snapshot. Edit to test new constraints.">
        <table className="tbl compact">
          <thead><tr><th>Version</th><th>Effective (IST)</th><th className="r">Identified goal</th><th className="r">Registration goal</th><th className="r">Visitor goal</th><th className="r">Budget</th><th /> </tr></thead>
          <tbody>{ds.targets.map((t, i) => (
            <tr key={i} className={s.target === t ? 'sel' : ''}>
              <td>{t.target_version} {s.target === t && <Badge tone="good">in force</Badge>} {t.source === 'app' && <span className="muted small">(edited)</span>}</td>
              <td>{msToISTDate(t.effective_at)}</td>
              <td className="r">{num(t.identified_external_people_goal)}</td><td className="r">{num(t.registration_goal)}</td>
              <td className="r">{num(t.unique_external_visitors_goal)}</td><td className="r">{inr(t.marketing_budget_inr)}</td>
              <td className="r nowrap"><button className="link" onClick={() => setTEdit({ t, i })}>Edit</button> <button className="link danger" onClick={() => confirm(`Delete target version "${t.target_version}"?`) && deleteTarget(i)}>Delete</button></td>
            </tr>
          ))}</tbody>
        </table>
        <button onClick={() => setTEdit({ t: { ...(s.target ?? ds.targets.at(-1)!), effective_at: cutoffOf(s.date) - 86399999 + 9 * 3600000, target_version: 'New plan', source: 'app' } })}>+ New target version</button>
      </Card>

      <Card title="Assumptions & decision thresholds" subtitle="These drive projections, verdicts and the simulator. They are assumptions, not data — the AI analyst labels them as such.">
        <div className="form cols3">
          <Field label="Show-rate assumption (pre-event)" hint="Registrant → verified visitor. 2025 actual: 68.75%"><input type="number" step="0.01" min={0} max={1} value={st.show_rate_assumption} onChange={e => updateSettings({ show_rate_assumption: Number(e.target.value) })} /></Field>
          <Field label="Walk-in share (pre-event)" hint="Share of visitors without registration. 2025: 6.1%"><input type="number" step="0.01" min={0} max={0.9} value={st.walkin_share_assumption} onChange={e => updateSettings({ walkin_share_assumption: Number(e.target.value) })} /></Field>
          <Field label="Minimum registrations to judge"><input type="number" min={0} value={st.min_volume} onChange={e => updateSettings({ min_volume: Number(e.target.value) })} /></Field>
          <Field label="Scale threshold (× blended unit cost)"><input type="number" step="0.05" value={st.scale_ratio} onChange={e => updateSettings({ scale_ratio: Number(e.target.value) })} /></Field>
          <Field label="Stop threshold (× blended unit cost)"><input type="number" step="0.05" value={st.stop_ratio} onChange={e => updateSettings({ stop_ratio: Number(e.target.value) })} /></Field>
          <Field label="Stop if opt-out rate ≥"><input type="number" step="0.01" value={st.optout_stop_rate} onChange={e => updateSettings({ optout_stop_rate: Number(e.target.value) })} /></Field>
          <Field label="Diminishing-returns elasticity"><input type="number" step="0.05" value={st.elasticity} onChange={e => updateSettings({ elasticity: Number(e.target.value) })} /></Field>
          <Field label="Attribution"><select value={st.attribution} onChange={e => updateSettings({ attribution: e.target.value as never })}><option value="registration_source">Registration source (default)</option><option value="first_touch">First touch</option></select></Field>
        </div>
      </Card>

      <Card title="Dataset" subtitle={ds.source_label} actions={<Badge tone={coreIsOriginal ? 'good' : 'changing'}>{coreIsOriginal ? 'Original dataset' : 'Imported dataset'}</Badge>}>
        <div className="two">
          <div>
            <table className="tbl compact"><tbody>{counts.map(([k, v]) => <tr key={k as string}><td>{k}</td><td className="r">{num(v as number)}</td></tr>)}</tbody></table>
            <p className="small muted">Coverage {ds.event.history_start} → {ds.event.history_end}. Event {s.eventStartDate} – {s.eventEndDate}.</p>
            <h4>Import deduplication</h4>
            <ul className="small">{ds.import_stats.map(x => <li key={x.table}>{x.table}: {num(x.rows_read)} rows read, {x.duplicate_ids_removed} duplicate IDs removed</li>)}</ul>
          </div>
          <div>
            <h4>Replace data</h4>
            <p className="small">Upload a workbook with the same sheets as the source (Event, Targets, Campaigns, Daily Marketing, People, Interest and Engagement, Registrations, Registration History, Check-ins) — or the CSV copies (event.csv, campaign_daily.csv, …). Everything recomputes; tasks are kept.</p>
            <input ref={fileRef} type="file" accept=".xlsx,.csv" multiple disabled={busy} onChange={e => onFiles(e.target.files)} />
            {busy && <p className="small muted">Parsing…</p>}
            {importMsg && <p className={`small ${importMsg.ok ? 'good' : 'bad'}`}>{importMsg.text}</p>}
            <h4>Export</h4>
            <div className="row gap wrap">
              <button onClick={exportMetrics}>Campaign metrics (CSV)</button>
              <button onClick={() => download(`growth_center_workspace_${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(ws, null, 1))}>Workspace (JSON)</button>
            </div>
            <h4>Reset</h4>
            <div className="row gap wrap">
              <button className="danger" onClick={() => confirm('Restore the original dataset (campaigns, daily records and targets revert)? Tasks and the decision log are kept.') && resetToOriginal(true)}>Restore original data</button>
              <button className="danger" onClick={() => confirm('Reset EVERYTHING including tasks and the decision log?') && resetToOriginal(false)}>Full reset</button>
            </div>
          </div>
        </div>
      </Card>

      <Card title="Storage" subtitle={`${storage.label}${lastSavedAt ? ` · last saved ${relTime(lastSavedAt)}` : ''}`} actions={<button onClick={() => reloadFromStorage()}>Reload saved state</button>}>
        <p className="small">{storage.kind === 'supabase' ? 'Changes are written to the shared Supabase table, so everyone using this deployment sees them. Last write wins.' : 'Changes are saved in this browser (IndexedDB) and survive reloads. Configure Supabase env vars to share state across users (see README).'}</p>
      </Card>

      <Card title="Data dictionary (what the AI analyst can query)">
        <div className="scroll-x"><table className="tbl compact">
          <thead><tr><th>Table</th><th>Description</th><th>Fields</th></tr></thead>
          <tbody>{Object.entries(TABLE_DOCS).map(([k, d]) => <tr key={k}><td><code>{k}</code></td><td className="small">{d.description}{d.caveat && <div className="bad">{d.caveat}</div>}</td><td className="small muted">{d.fields.join(', ')}</td></tr>)}</tbody>
        </table></div>
      </Card>
      {tEdit && <TargetForm initial={tEdit.t} index={tEdit.i} onClose={() => setTEdit(null)} />}
    </div>
  )
}

function TargetForm({ initial, index, onClose }: { initial: Target; index?: number; onClose: () => void }) {
  const [t, setT] = useState<Target>(initial)
  const [date, setDate] = useState(msToISTDate(initial.effective_at))
  const n = (k: keyof Target) => (e: React.ChangeEvent<HTMLInputElement>) => setT(x => ({ ...x, [k]: Number(e.target.value) }))
  return (
    <Modal title={index === undefined ? 'New target version' : `Edit "${initial.target_version}"`} onClose={onClose}>
      <div className="form">
        <Field label="Version name"><input value={t.target_version} onChange={e => setT(x => ({ ...x, target_version: e.target.value }))} /></Field>
        <Field label="Effective from (IST date, 09:00)"><input type="date" value={date} onChange={e => setDate(e.target.value)} /></Field>
        <Field label="Identified people goal"><input type="number" min={0} value={t.identified_external_people_goal} onChange={n('identified_external_people_goal')} /></Field>
        <Field label="Registration goal"><input type="number" min={0} value={t.registration_goal} onChange={n('registration_goal')} /></Field>
        <Field label="Unique visitor goal"><input type="number" min={0} value={t.unique_external_visitors_goal} onChange={n('unique_external_visitors_goal')} /></Field>
        <Field label="Marketing budget (₹)"><input type="number" min={0} value={t.marketing_budget_inr} onChange={n('marketing_budget_inr')} /></Field>
      </div>
      <div className="row gap end"><button className="ghost" onClick={onClose}>Cancel</button>
        <button className="primary" onClick={() => { upsertTarget({ ...t, effective_at: cutoffOf(date) - 86399999 + 9 * 3600000, source: 'app' }, index); onClose() }}>Save</button></div>
    </Modal>
  )
}
