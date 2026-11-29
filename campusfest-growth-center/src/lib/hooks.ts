import { useMemo } from 'react'
import { snapshot } from '../analytics/engine'
import { useStore } from '../data/store'

export function useSnap() {
  const ds = useStore(s => s.ds)!
  const ws = useStore(s => s.ws)!
  const s = useMemo(() => snapshot(ds, ws.settings), [ds, ws.settings])
  const campaignIds = useMemo(() => ds.campaigns.map(c => c.campaign_id), [ds.campaigns])
  return { ds, ws, s, campaignIds }
}
