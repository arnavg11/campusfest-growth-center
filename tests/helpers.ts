import { readFileSync } from 'node:fs'
import { decodeCore } from '../src/data/codec'
import { defaultSettings } from '../src/data/defaults'
import type { Dataset, Settings } from '../src/data/types'
export function loadSeed(): { ds: Dataset; settings: Settings } {
  const raw = JSON.parse(readFileSync(new URL('../public/seed.json', import.meta.url), 'utf8'))
  const ds = { ...decodeCore(raw.core), ...raw.editable } as Dataset
  return { ds, settings: defaultSettings(ds) }
}
