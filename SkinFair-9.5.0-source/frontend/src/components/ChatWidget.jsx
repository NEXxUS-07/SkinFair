import { useLocation } from 'react-router-dom'
import { useEffect, useRef, useState } from 'react'
import { useT } from '../i18n'
import { Bot, Loader2, MessageCircle, Send, Sparkles, X } from 'lucide-react'
import { toAssistantContext, useAssistant } from '../context/AssistantContext'
import { assistantApi, errorMessage } from '../utils/api'
import { CLASS_META } from '../utils/classes'

const SUGGEST_RESULT = ['Is this serious?', 'What should I do next?', 'How is it treated?', 'What does the heatmap show?']
const SUGGEST_GENERAL = ['What are the ABCDE warning signs?', 'How accurate is the AI?', 'How can I prevent skin cancer?', 'How was fairness improved?']

// minimal, safe markdown: **bold** and line breaks only
const URGENCY = {
  urgent: ['bg-red-600 text-white', 'Seek urgent care'],
  soon: ['bg-red-50 text-red-700 ring-1 ring-red-200 dark:bg-red-500/10 dark:text-red-300 dark:ring-red-500/30', 'See a dermatologist within ~2 weeks'],
  routine: ['bg-amber-50 text-amber-800 ring-1 ring-amber-200 dark:bg-amber-500/10 dark:text-amber-200 dark:ring-amber-500/30', 'Book a routine appointment'],
}
const render = (t) => t.split(/(\*\*[^*]+\*\*)/g).map((part, i) => (part.startsWith('**') ? <b key={i}>{part.slice(2, -2)}</b> : <span key={i}>{part}</span>))

export default function ChatWidget() {
  // phone camera screen: the capture button needs the corner
  const loc = useLocation()
  const liveCam = loc.pathname === '/predict' && new URLSearchParams(loc.search).get('mode') === 'live'
  const t = useT()
  const { context: raw, open, setOpen } = useAssistant()
  const context = toAssistantContext(raw)
  const [msgs, setMsgs] = useState([])
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const end = useRef(null)
  // after an analysis the small button opens out for a few seconds: "Ask about this result"
  const [hint, setHint] = useState(false)
  const ctxKey = context?.predicted_class || context?.condition || ''
  useEffect(() => { if (!ctxKey) return undefined; setHint(true); const id = setTimeout(() => setHint(false), 6000); return () => clearTimeout(id) }, [ctxKey])

  useEffect(() => { end.current?.scrollIntoView({ behavior: 'smooth' }) }, [msgs, busy])

  const topic = context?.predicted_class ? CLASS_META[context.predicted_class]?.name : context?.condition
  const send = async (text) => {
    const q = (text ?? input).trim()
    if (!q || busy) return
    setInput('')
    const history = msgs.map(({ role, content }) => ({ role, content }))
    setMsgs((m) => [...m, { role: 'user', content: q }])
    setBusy(true)
    try {
      const r = await assistantApi.chat(q, context, history)
      setMsgs((m) => [...m, { role: 'assistant', content: r.answer, source: r.source, urgency: r.urgency, suggestions: r.suggestions }])
    } catch (e) {
      setMsgs((m) => [...m, { role: 'assistant', content: `Sorry — ${errorMessage(e)}`, error: true }])
    } finally { setBusy(false) }
  }

  return (
    <div className="no-print">
      {!open && (
        <button onClick={() => setOpen(true)} title={t('Ask SkinFair')} data-testid="chat-fab" className={`chat-fab ${liveCam ? 'hidden sm:flex' : 'flex'} fixed bottom-5 right-5 z-40 h-12 items-center justify-center gap-2 rounded-full bg-gradient-to-br from-brand-500 to-brand-700 text-sm font-bold text-white shadow-glow transition-all duration-300 hover:scale-105 ${hint ? 'px-4' : 'w-12'}`} aria-label="Open AI assistant">
          <MessageCircle className="h-5 w-5 flex-none" />{hint && <span className="whitespace-nowrap">{t('Ask about this result')}</span>}
          {topic && <span className="absolute -right-1 -top-1 h-3 w-3 animate-pulse rounded-full bg-emerald-400 ring-2 ring-white" />}
        </button>
      )}
      {open && (
        <div role="dialog" aria-label="SkinFair assistant" className="fixed bottom-4 right-4 z-50 flex h-[min(620px,calc(100vh-2rem))] w-[min(400px,calc(100vw-2rem))] animate-pop flex-col overflow-hidden rounded-3xl bg-surface shadow-pop ring-1 ring-line">
          <div className="flex items-center gap-3 bg-gradient-to-r from-brand-700 to-brand-500 px-4 py-3 text-white">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/15"><Bot className="h-5 w-5" /></div>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold">SkinFair Assistant</p>
              <p className="truncate text-xs text-brand-100">{topic ? `Talking about: ${topic}` : 'Ask about skin conditions or how the AI works'}</p>
            </div>
            <button onClick={() => setOpen(false)} className="rounded-lg p-1 hover:bg-white/15" aria-label="Close"><X className="h-5 w-5" /></button>
          </div>
          <div className="flex-1 space-y-3 overflow-y-auto p-4" aria-live="polite">
            {msgs.length === 0 && (
              <div className="rounded-xl bg-subtle p-3 text-sm text-ink2">
                <p className="flex items-center gap-1.5 font-semibold text-ink"><Sparkles className="h-4 w-4 text-accent" /> Hi! How can I help?</p>
                <p className="mt-1">{topic ? `I can explain your ${topic} result, its risk and next steps.` : 'Run an analysis and I can explain the result — or ask a general question.'}</p>
              </div>
            )}
            {msgs.map((m, i) => (
              <div key={i} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                <div className={`max-w-[85%] whitespace-pre-line rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed ${m.role === 'user' ? 'rounded-br-md bg-brand-600 text-white' : m.error ? 'rounded-bl-md bg-red-50 text-red-700 dark:bg-red-500/10 dark:text-red-300' : 'rounded-bl-md bg-subtle text-ink'}`}>
                  {URGENCY[m.urgency] && <p className={`mb-2 inline-block rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${URGENCY[m.urgency][0]}`}>{URGENCY[m.urgency][1]}</p>}
                  <div>{render(m.content)}</div>
                  {m.source && <p className="mt-1.5 text-[10px] uppercase tracking-wide opacity-50">{m.source === 'claude' ? 'Claude' : 'Knowledge base'}</p>}
                </div>
              </div>
            ))}
            {busy && <div className="flex items-center gap-2 text-xs text-muted"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Thinking…</div>}
            <div ref={end} />
          </div>
          <div className="border-t border-line p-3">
            <div className="mb-2 flex flex-wrap gap-1.5">
              {(msgs.findLast?.((m) => m.suggestions?.length)?.suggestions || (topic ? SUGGEST_RESULT : SUGGEST_GENERAL)).map((s) => (
                <button key={s} onClick={() => send(s)} disabled={busy} className="rounded-full bg-accent-soft px-2.5 py-1 text-[11px] font-medium text-accent hover:ring-1 hover:ring-accent/30">{s}</button>
              ))}
            </div>
            <form onSubmit={(e) => { e.preventDefault(); send() }} className="flex gap-2">
              <input value={input} onChange={(e) => setInput(e.target.value)} placeholder="Type your question…" maxLength={1000} className="input flex-1" aria-label="Your question" />
              <button type="submit" disabled={busy || !input.trim()} className="flex h-10 w-10 flex-none items-center justify-center rounded-lg bg-brand-600 text-white hover:bg-brand-700 disabled:opacity-50" aria-label="Send"><Send className="h-4 w-4" /></button>
            </form>
            <p className="mt-1.5 text-center text-[10px] text-muted">General health information — not a diagnosis.</p>
          </div>
        </div>
      )}
    </div>
  )
}
