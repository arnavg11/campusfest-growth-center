import { useEffect, useRef, useState } from 'react'
import { runTurn, userKey, userModel, type Content, type ToolTrace } from '../ai/agent'
import { applyPending } from '../ai/tools'
import { dismissPending, useStore } from '../data/store'

interface Msg { role: 'user' | 'assistant' | 'note' | 'error'; text: string; tools?: ToolTrace[]; pendingIds?: string[]; model?: string }
const STORE_KEY = 'campusfest.chat.v1'
const SUGGESTIONS = [
  'How are we tracking against the visitor goal, and what is driving the gap?',
  'Which campaign should we cut, and where should the money go? Simulate it.',
  'Why did Paid Social underperform? Show the funnel step where it breaks.',
  'What changed between 1 March and 1 April?',
  'Create a task for the top recommendation.',
  'What share of our visitors were women?',
]

function load(): { msgs: Msg[]; contents: Content[]; model?: string } {
  try { return JSON.parse(localStorage.getItem(STORE_KEY) ?? '') } catch { return { msgs: [], contents: [] } }
}

function esc(s: string) { return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') }
function inline(s: string) { return esc(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/`([^`]+)`/g, '<code>$1</code>').replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>') }
/** Tiny markdown renderer: paragraphs, bullets, numbered lists, headings, tables. Input is escaped first. */
function Markdown({ text }: { text: string }) {
  const lines = text.split('\n'); const out: string[] = []; let list: 'ul' | 'ol' | null = null; let table: string[][] = []
  const flushList = () => { if (list) { out.push(`</${list}>`); list = null } }
  const flushTable = () => {
    if (!table.length) return
    const rows = table.filter(r => !r.every(c => /^:?-{2,}:?$/.test(c.trim())))
    out.push(`<table class="tbl compact"><thead><tr>${rows[0].map(c => `<th>${inline(c.trim())}</th>`).join('')}</tr></thead><tbody>${rows.slice(1).map(r => `<tr>${r.map(c => `<td>${inline(c.trim())}</td>`).join('')}</tr>`).join('')}</tbody></table>`)
    table = []
  }
  for (const raw of lines) {
    const l = raw.trimEnd()
    if (/^\s*\|.*\|\s*$/.test(l)) { flushList(); table.push(l.trim().slice(1, -1).split('|')); continue } else flushTable()
    const ul = l.match(/^\s*[-*•]\s+(.*)/), ol = l.match(/^\s*\d+[.)]\s+(.*)/), h = l.match(/^#{1,4}\s+(.*)/)
    if (ul) { if (list !== 'ul') { flushList(); out.push('<ul>'); list = 'ul' } out.push(`<li>${inline(ul[1])}</li>`) }
    else if (ol) { if (list !== 'ol') { flushList(); out.push('<ol>'); list = 'ol' } out.push(`<li>${inline(ol[1])}</li>`) }
    else { flushList(); if (h) out.push(`<p><strong>${inline(h[1])}</strong></p>`); else if (l.trim()) out.push(`<p>${inline(l)}</p>`) }
  }
  flushList(); flushTable()
  return <div className="md" dangerouslySetInnerHTML={{ __html: out.join('') }} />
}

export default function Chat({ onClose }: { onClose: () => void }) {
  const initial = useRef(load())
  const [msgs, setMsgs] = useState<Msg[]>(initial.current.msgs ?? [])
  const [contents, setContents] = useState<Content[]>(initial.current.contents ?? [])
  const [model, setModel] = useState<string | undefined>(initial.current.model)
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [live, setLive] = useState<ToolTrace[]>([])
  const [showSettings, setShowSettings] = useState(false)
  const [notes, setNotes] = useState<string[]>([])
  const pending = useStore(s => s.pending)
  const snapshotDate = useStore(s => s.ws?.settings.snapshot_date)
  const endRef = useRef<HTMLDivElement>(null)

  useEffect(() => { try { localStorage.setItem(STORE_KEY, JSON.stringify({ msgs: msgs.slice(-60), contents: contents.slice(-40), model })) } catch { /* quota */ } }, [msgs, contents, model])
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth' }) }, [msgs, busy, live])

  const send = async (text: string) => {
    const q = text.trim(); if (!q || busy) return
    setInput(''); setBusy(true); setLive([])
    setMsgs(m => [...m, { role: 'user', text: q }])
    const prefix = [...notes, `(Dashboard snapshot is currently ${snapshotDate}.)`].join('\n')
    setNotes([])
    try {
      // keep history bounded: drop oldest whole exchanges (cut only before a plain user text turn)
      let hist = contents
      while (JSON.stringify(hist).length > 120_000) { const i = hist.findIndex((c, k) => k > 0 && c.role === 'user' && c.parts.some(p => p.text)); if (i <= 0) { hist = []; break } hist = hist.slice(i) }
      const r = await runTurn(hist, `${prefix}\n\n${q}`, { model, onTool: t => setLive(l => [...l, t]) })
      setContents(r.contents); setModel(r.model)
      setMsgs(m => [...m, { role: 'assistant', text: r.text, tools: r.tools, pendingIds: r.pendingIds, model: r.model }])
    } catch (e) {
      const err = e as Error & { code?: string }
      setMsgs(m => [...m, { role: 'error', text: err.code === 'NO_KEY' ? 'The AI analyst needs a Gemini API key. Either set GEMINI_API_KEY on the server (Vercel env var) or paste a free key from aistudio.google.com/apikey in chat settings (⚙).' : `Request failed: ${err.message}` }])
      if (err.code === 'NO_KEY') setShowSettings(true)
    } finally { setBusy(false); setLive([]) }
  }

  const confirmAction = (id: string) => {
    const res = applyPending(id)
    setMsgs(m => [...m, { role: 'note', text: `✓ Confirmed — ${res}` }])
    setNotes(n => [...n, `[System note: the user confirmed action ${id}. Result: ${res}.]`])
  }
  const rejectAction = (id: string) => {
    const p = pending.find(x => x.id === id)
    dismissPending(id)
    setMsgs(m => [...m, { role: 'note', text: `✕ Cancelled — ${p?.summary ?? id}` }])
    setNotes(n => [...n, `[System note: the user cancelled action ${id}; nothing was changed.]`])
  }
  const reset = () => { setMsgs([]); setContents([]); setModel(undefined); setNotes([]); pending.forEach(p => dismissPending(p.id)) }

  return (
    <aside className="chat" aria-label="AI growth analyst">
      <header className="chat-h">
        <div><strong>AI Growth Analyst</strong><div className="small muted">Answers from live app data · actions need your confirmation{model ? ` · ${model}` : ''}</div></div>
        <div className="row gap"><button className="ghost" title="Chat settings" onClick={() => setShowSettings(v => !v)}>⚙</button><button className="ghost" title="New chat" onClick={reset}>↺</button><button className="ghost" title="Close" onClick={onClose}>✕</button></div>
      </header>
      {showSettings && <ChatSettings onDone={() => setShowSettings(false)} />}
      <div className="chat-body">
        {!msgs.length && (
          <div className="chat-empty">
            <p className="small">Ask about performance, bottlenecks, budget moves or tasks. The analyst calls the same engine as the dashboard, shows which data it used, and says when the data can't answer.</p>
            <div className="sugs">{SUGGESTIONS.map(s => <button key={s} className="sug" onClick={() => send(s)}>{s}</button>)}</div>
          </div>
        )}
        {msgs.map((m, i) => (
          <div key={i} className={`msg m-${m.role}`}>
            {m.role === 'assistant' ? <Markdown text={m.text} /> : <div className="pre-wrap">{m.text}</div>}
            {m.tools && m.tools.length > 0 && (
              <details className="trace"><summary>Used {m.tools.length} data tool{m.tools.length > 1 ? 's' : ''}</summary>
                <ul>{m.tools.map((t, k) => <li key={k} className={t.ok ? '' : 'bad'}><code>{t.summary}</code></li>)}</ul>
              </details>
            )}
            {m.pendingIds?.map(id => {
              const p = pending.find(x => x.id === id)
              return p ? (
                <div key={id} className="pending">
                  <div className="small"><strong>Proposed action</strong> — {p.summary}</div>
                  <div className="row gap"><button className="primary" onClick={() => confirmAction(id)}>Confirm</button><button className="ghost" onClick={() => rejectAction(id)}>Cancel</button></div>
                </div>
              ) : null
            })}
          </div>
        ))}
        {busy && <div className="msg m-assistant thinking"><span className="dots">Analysing</span>{live.length > 0 && <ul className="small muted">{live.map((t, k) => <li key={k}><code>{t.summary}</code></li>)}</ul>}</div>}
        <div ref={endRef} />
      </div>
      <form className="chat-in" onSubmit={e => { e.preventDefault(); send(input) }}>
        <textarea rows={2} value={input} placeholder="Ask the analyst…  (Enter to send, Shift+Enter for new line)" onChange={e => setInput(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(input) } }} />
        <button className="primary" disabled={busy || !input.trim()}>Send</button>
      </form>
    </aside>
  )
}

function ChatSettings({ onDone }: { onDone: () => void }) {
  const [k, setK] = useState(userKey.get())
  const [m, setM] = useState(userModel.get())
  return (
    <div className="chat-settings small">
      <p>By default the chat uses the deployment's server-side Gemini key. If none is configured, paste your own free key (stored only in this browser, sent directly to Google).</p>
      <label className="field"><span>Gemini API key (optional)</span><input type="password" value={k} onChange={e => setK(e.target.value)} placeholder="AIza…" /></label>
      <label className="field"><span>Model (optional)</span><input value={m} onChange={e => setM(e.target.value)} placeholder="gemini-2.5-flash" /></label>
      <div className="row gap end"><button className="ghost" onClick={() => { userKey.set(''); userModel.set(''); setK(''); setM('') }}>Clear</button><button className="primary" onClick={() => { userKey.set(k.trim()); userModel.set(m.trim()); onDone() }}>Save</button></div>
    </div>
  )
}
