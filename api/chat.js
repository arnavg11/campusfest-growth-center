// Vercel serverless function: thin proxy to the Gemini API so the API key never reaches the browser.
// Env: GEMINI_API_KEY (required), GEMINI_MODEL (optional, e.g. gemini-2.5-flash).
const FALLBACKS = ['gemini-2.5-flash', 'gemini-3.5-flash', 'gemini-2.5-flash-lite']
const MAX_BODY = 900_000

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' })
  const key = process.env.GEMINI_API_KEY
  if (!key) return res.status(501).json({ error: 'GEMINI_API_KEY is not configured on the server.', code: 'NO_SERVER_KEY' })
  let body = req.body
  if (typeof body === 'string') { try { body = JSON.parse(body) } catch { return res.status(400).json({ error: 'Invalid JSON' }) } }
  if (!body || !Array.isArray(body.contents)) return res.status(400).json({ error: 'contents[] required' })
  if (JSON.stringify(body).length > MAX_BODY) return res.status(413).json({ error: 'Conversation too long — start a new chat.' })
  const { contents, systemInstruction, tools, toolConfig, generationConfig, model } = body
  const pinned = typeof model === 'string' && /^[\w.-]+$/.test(model) ? model : null
  const models = pinned ? [pinned] : [...new Set([process.env.GEMINI_MODEL, ...FALLBACKS].filter(Boolean))]
  let last = { status: 502, error: 'No model responded' }
  for (const m of models) {
    try {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify({ contents, systemInstruction, tools, toolConfig, generationConfig }),
      })
      const j = await r.json().catch(() => ({}))
      if (r.ok) return res.status(200).json({ ...j, _model: m })
      last = { status: r.status, error: `${m}: ${j?.error?.message ?? r.statusText}` }
      if (![404, 429, 500, 503].includes(r.status)) break // request/schema errors won't be fixed by another model
    } catch (e) {
      last = { status: 502, error: `${m}: ${e.message}` }
    }
  }
  return res.status(last.status).json(last)
}
