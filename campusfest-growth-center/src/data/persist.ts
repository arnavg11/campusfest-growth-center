// Storage adapters. Default: the browser's IndexedDB (works with zero setup).
// If VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY are set at build time, state is stored in Supabase
// so every teammate/reviewer sees the same saved changes.
import { get, set, del } from 'idb-keyval'
import { decodeCore, encodeCore } from './codec'
import type { CoreData, Workspace } from './types'

export interface Adapter {
  kind: 'local' | 'supabase'
  label: string
  loadWorkspace(): Promise<Workspace | null>
  saveWorkspace(w: Workspace): Promise<void>
  loadCore(): Promise<CoreData | null>
  saveCore(c: CoreData | null): Promise<void> // null = use the bundled original dataset
}

const K_WS = 'campusfest.workspace.v1'
const K_CORE = 'campusfest.core.v1'

export const localAdapter: Adapter = {
  kind: 'local',
  label: 'This browser (IndexedDB)',
  async loadWorkspace() { return (await get(K_WS)) ?? null },
  async saveWorkspace(w) { await set(K_WS, w) },
  async loadCore() { const c = await get(K_CORE); return c ? decodeCore(c) : null },
  async saveCore(c) { if (c) await set(K_CORE, encodeCore(c)); else await del(K_CORE) },
}

const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env ?? {}
const SB_URL = env.VITE_SUPABASE_URL
const SB_KEY = env.VITE_SUPABASE_ANON_KEY
export const SB_TABLE = env.VITE_SUPABASE_TABLE || 'growth_center_state'

function supabaseAdapter(url: string, key: string): Adapter {
  let clientP: Promise<any> | null = null
  const client = () => (clientP ??= import('@supabase/supabase-js').then(m => m.createClient(url, key)))
  const read = async (id: string) => {
    const sb = await client()
    const { data, error } = await sb.from(SB_TABLE).select('data').eq('id', id).maybeSingle()
    if (error) throw new Error(`Supabase read failed: ${error.message}`)
    return data?.data ?? null
  }
  const write = async (id: string, value: unknown) => {
    const sb = await client()
    const { error } = await sb.from(SB_TABLE).upsert({ id, data: value, updated_at: new Date().toISOString() })
    if (error) throw new Error(`Supabase write failed: ${error.message}`)
  }
  return {
    kind: 'supabase',
    label: 'Shared Supabase database',
    async loadWorkspace() { return (await read('workspace')) as Workspace | null },
    async saveWorkspace(w) { await write('workspace', w); await localAdapter.saveWorkspace(w) },
    async loadCore() { const c = await read('core'); return c ? decodeCore(c) : null },
    async saveCore(c) {
      if (c) await write('core', encodeCore(c))
      else { const sb = await client(); await sb.from(SB_TABLE).delete().eq('id', 'core') }
    },
  }
}

export const adapter: Adapter = SB_URL && SB_KEY ? supabaseAdapter(SB_URL, SB_KEY) : localAdapter
