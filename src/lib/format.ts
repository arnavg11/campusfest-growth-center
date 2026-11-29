import { IST_OFFSET_MS } from '../data/parse'
export const inr = (x: number | null | undefined, digits = 0) =>
  x === null || x === undefined || !isFinite(x) ? '—' : `${x < 0 ? '−' : ''}₹${Math.abs(x).toLocaleString('en-IN', { maximumFractionDigits: digits, minimumFractionDigits: digits })}`
export const num = (x: number | null | undefined, digits = 0) =>
  x === null || x === undefined || !isFinite(x) ? '—' : x.toLocaleString('en-IN', { maximumFractionDigits: digits, minimumFractionDigits: digits })
export const pct = (x: number | null | undefined, digits = 0) =>
  x === null || x === undefined || !isFinite(x) ? '—' : `${(x * 100).toFixed(digits)}%`
export const shortDate = (d: string) => {
  const [y, m, day] = d.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, day)).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' })
}
export const longDate = (d: string) => {
  const [y, m, day] = d.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, day)).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
}
export const istDateTime = (ms: number) => new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 16).replace('T', ' ')
export const relTime = (ms: number) => {
  const s = Math.round((Date.now() - ms) / 1000)
  if (s < 60) return 'just now'; if (s < 3600) return `${Math.round(s / 60)} min ago`
  if (s < 86400) return `${Math.round(s / 3600)} h ago`; return new Date(ms).toLocaleDateString('en-IN')
}
// Categorical slots (validated palette, fixed order). Colour follows the campaign, never its rank.
export const SERIES = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647']
export const campaignColor = (ids: string[], id: string) => { const i = ids.indexOf(id); return i >= 0 ? SERIES[i % SERIES.length] : '#8a8a8a' }
