// Conversation loop with Gemini function calling. Tools execute in the browser against live app state.
// Transport: the /api/chat serverless proxy (key stays on the server). If the server has no key, a user can paste
// their own Gemini key in the chat settings; it is kept in this browser only and sent straight to Google.
import { declarations, executeTool, systemPrompt } from './tools'

export interface Part { text?: string; thought?: boolean; thoughtSignature?: string; functionCall?: { name: string; args?: Record<string, unknown>; id?: string }; functionResponse?: { name: string; response: Record<string, unknown>; id?: string } }
export interface Content { role: 'user' | 'model'; parts: Part[] }
export interface ToolTrace { name: string; args: Record<string, unknown>; ok: boolean; summary: string }
export interface TurnResult { text: string; contents: Content[]; tools: ToolTrace[]; model?: string; pendingIds: string[] }

export const FALLBACK_MODELS = ['gemini-2.5-flash', 'gemini-3.5-flash', 'gemini-2.5-flash-lite']
const KEY_STORAGE = 'campusfest.gemini_key'
const MODEL_STORAGE = 'campusfest.gemini_model'

export const userKey = {
  get: () => { try { return localStorage.getItem(KEY_STORAGE) ?? '' } catch { return '' } },
  set: (k: string) => { try { k ? localStorage.setItem(KEY_STORAGE, k) : localStorage.removeItem(KEY_STORAGE) } catch { /* storage unavailable */ } },
}
export const userModel = {
  get: () => { try { return localStorage.getItem(MODEL_STORAGE) ?? '' } catch { return '' } },
  set: (m: string) => { try { m ? localStorage.setItem(MODEL_STORAGE, m) : localStorage.removeItem(MODEL_STORAGE) } catch { /* storage unavailable */ } },
}

export type LLMCall = (body: Record<string, unknown>, model?: string) => Promise<{ json: any; model: string }>

async function viaServer(body: Record<string, unknown>, model?: string) {
  const res = await fetch('/api/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...body, model }) })
  const json = await res.json().catch(() => ({}))
  if (res.status === 501 || res.status === 404 || res.status === 405) { const e = new Error(json.error ?? 'No server key'); (e as any).code = 'NO_SERVER'; throw e }
  if (!res.ok) throw new Error(json.error ?? `Model request failed (${res.status})`)
  return { json, model: json._model ?? model ?? '' }
}

async function direct(body: Record<string, unknown>, model?: string) {
  const key = userKey.get()
  if (!key) { const e = new Error('No Gemini API key configured.'); (e as any).code = 'NO_KEY'; throw e }
  const models = [...new Set([model, userModel.get(), ...FALLBACK_MODELS].filter(Boolean) as string[])]
  let last = ''
  for (const m of models) {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': key }, body: JSON.stringify(body) })
    const json = await res.json().catch(() => ({}))
    if (res.ok) return { json, model: m }
    last = `${m}: ${json?.error?.message ?? res.statusText} (${res.status})`
    if (model || ![404, 429, 500, 503].includes(res.status)) break // don't switch models mid-conversation or on request errors
  }
  throw new Error(last)
}

/** Default transport: server proxy first, then the browser-held key. */
export const defaultLLM: LLMCall = async (body, model) => {
  if (!userKey.get()) {
    try { return await viaServer(body, model) } catch (e) { if ((e as any).code !== 'NO_SERVER') throw e }
  }
  return direct(body, model)
}

function summarize(name: string, args: Record<string, unknown>, res: Record<string, unknown>): string {
  if (res.error) return `error: ${res.error}`
  const a = Object.entries(args).filter(([, v]) => v !== undefined && v !== '' && !(Array.isArray(v) && !v.length)).map(([k, v]) => `${k}=${typeof v === 'object' ? JSON.stringify(v) : v}`).join(', ')
  return `${name}(${a.length > 140 ? a.slice(0, 140) + '…' : a})`
}

export async function runTurn(history: Content[], userText: string, opts: { llm?: LLMCall; model?: string; maxSteps?: number; onTool?: (t: ToolTrace) => void } = {}): Promise<TurnResult> {
  const llm = opts.llm ?? defaultLLM
  const contents: Content[] = [...history, { role: 'user', parts: [{ text: userText }] }]
  const tools: ToolTrace[] = []; const pendingIds: string[] = []
  let model = opts.model
  for (let step = 0; step < (opts.maxSteps ?? 10); step++) {
    const body = {
      systemInstruction: { parts: [{ text: systemPrompt() }] },
      contents: [...contents],
      tools: [{ functionDeclarations: declarations }],
      toolConfig: { functionCallingConfig: { mode: 'AUTO' } },
      generationConfig: { temperature: 0.2, maxOutputTokens: 2048 },
    }
    const { json, model: used } = await llm(body, model)
    model = used || model
    const cand = json?.candidates?.[0]
    if (!cand?.content?.parts?.length) {
      const reason = cand?.finishReason ?? json?.promptFeedback?.blockReason ?? 'empty response'
      return { text: `The model returned no answer (${reason}). Please rephrase or try again.`, contents, tools, model, pendingIds }
    }
    const content: Content = { role: 'model', parts: cand.content.parts }
    contents.push(content)
    const calls = content.parts.filter(p => p.functionCall)
    if (!calls.length) {
      const text = content.parts.filter(p => p.text && !p.thought).map(p => p.text).join('').trim()
      return { text: text || '(no text returned)', contents, tools, model, pendingIds }
    }
    const responses: Part[] = calls.map(p => {
      const { name, args = {}, id } = p.functionCall!
      const response = executeTool(name, args)
      if (response.action_id) pendingIds.push(String(response.action_id))
      const t = { name, args, ok: !response.error, summary: summarize(name, args, response) }
      tools.push(t); opts.onTool?.(t)
      return { functionResponse: { name, response, ...(id ? { id } : {}) } }
    })
    contents.push({ role: 'user', parts: responses })
  }
  return { text: 'I stopped after too many tool steps without reaching an answer. Try a narrower question.', contents, tools, model, pendingIds }
}
