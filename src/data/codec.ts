// Compact columnar encoding for large tables (seed file, storage).
import type { CoreData, Dataset, EditableData } from './types'

type Table = { cols: string[]; rows: unknown[][] }
const BIG = ['people', 'interactions', 'registrations', 'history', 'checkins'] as const

function enc<T extends object>(items: T[]): Table {
  const cols = items.length ? Object.keys(items[0]) : []
  return { cols, rows: items.map(it => cols.map(c => (it as Record<string, unknown>)[c])) }
}
function dec<T>(t: Table | unknown[]): T[] {
  if (Array.isArray(t)) return t as T[] // already plain
  return t.rows.map(r => Object.fromEntries(t.cols.map((c, i) => [c, r[i]])) as T)
}

export function encodeCore(d: CoreData): Record<string, unknown> {
  const out: Record<string, unknown> = { ...d }
  for (const k of BIG) out[k] = enc(d[k] as object[])
  return out
}
export function decodeCore(o: Record<string, unknown>): CoreData {
  const out = { ...o } as Record<string, unknown>
  for (const k of BIG) out[k] = dec(o[k] as Table)
  return out as unknown as CoreData
}
export function splitDataset(d: Dataset): { core: CoreData; editable: EditableData } {
  const { campaigns, daily, targets, owners, ...core } = d
  return { core, editable: { campaigns, daily, targets, owners } }
}
