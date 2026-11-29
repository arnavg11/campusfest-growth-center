// Usage: npx vite-node scripts/build-seed.ts <input.xlsx> <out.json>
import readXlsxFile, { readSheetNames } from 'read-excel-file/node'
import { writeFileSync } from 'node:fs'
import { buildDataset, resolverFrom } from '../src/data/parse'
import { encodeCore, splitDataset } from '../src/data/codec'

const [input, out] = process.argv.slice(2)
const names = await readSheetNames(input)
const sheets: Record<string, any[][]> = {}
for (const n of names) sheets[n] = await readXlsxFile(input, { sheet: n })
const ds = buildDataset(resolverFrom(sheets), 'CampusFest 2025 attendee dataset (original)')
const { core, editable } = splitDataset(ds)
writeFileSync(out, JSON.stringify({ core: encodeCore(core), editable }))
console.log('wrote', out, ds.import_stats)
console.log('people', ds.people.length, 'interactions', ds.interactions.length, 'campaigns', ds.campaigns.length, 'daily', ds.daily.length)
console.log('event', new Date(ds.event.event_starts_at).toISOString(), ds.targets.map(t => [new Date(t.effective_at).toISOString(), t.marketing_budget_inr]))
