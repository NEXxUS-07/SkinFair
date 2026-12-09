import { useEffect, useMemo, useRef, useState } from 'react'
import { ImagePlus, Lock, Send, Trash2, X } from 'lucide-react'
import { chatApi, errorMessage } from '../utils/api'
import { useLiveEvent } from '../utils/live'

const time = (d) => new Date(d).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })

function ChatPhoto({ pid, mid }) {
  const [url, setUrl] = useState(null)
  const [big, setBig] = useState(false)
  useEffect(() => {
    let u = null
    chatApi.photo(pid, mid).then((b) => { u = URL.createObjectURL(b); setUrl(u) }).catch(() => setUrl(''))
    return () => { if (u) URL.revokeObjectURL(u) }
  }, [pid, mid])
  if (url === null) return <div className="h-40 w-48 animate-pulse rounded-xl bg-slate-200" />
  if (!url) return <p className="text-xs italic text-slate-500">Photo unavailable</p>
  return (
    <>
      <button type="button" onClick={() => setBig(true)} className="block"><img src={url} alt="Photo in the chat" className="max-h-56 max-w-full rounded-xl object-cover" /></button>
      {big && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/80 p-4" onClick={() => setBig(false)}>
          <img src={url} alt="Photo in the chat, full size" className="max-h-full max-w-full rounded-xl" />
          <button aria-label="Close" className="absolute right-4 top-4 rounded-full bg-white/90 p-2"><X className="h-5 w-5" /></button>
        </div>
      )}
    </>
  )
}

/** Secure chat on one case, between the patient and the doctors on it. Always light (lives on the report page). */
export default function CaseChat({ pid, autoFocus }) {
  const [data, setData] = useState(null)
  const [err, setErr] = useState('')
  const [text, setText] = useState('')
  const [photo, setPhoto] = useState(null)
  const [busy, setBusy] = useState(false)
  const list = useRef(null)
  const file = useRef(null)
  const box = useRef(null)

  const load = () => chatApi.messages(pid).then((d) => { setData(d); setErr('') }).catch((e) => setErr(errorMessage(e)))
  useEffect(() => { load() }, [pid]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (autoFocus && data) box.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }, [autoFocus, !!data]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (list.current) list.current.scrollTop = list.current.scrollHeight }, [data?.messages?.length])
  useLiveEvent(['case.message'], (ev) => { if (ev.case === pid) load() })

  const preview = useMemo(() => (photo ? URL.createObjectURL(photo) : null), [photo])
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview) }, [preview])

  const send = async (e) => {
    e.preventDefault()
    if (!text.trim() && !photo) return
    const sentText = text, sentPhoto = photo
    setBusy(true)
    try {
      await chatApi.send(pid, sentText.trim(), sentPhoto)
      // clear only what was sent: the user may already be typing the next message or picking another photo
      setText((t) => (t === sentText ? '' : t))
      setPhoto((p) => (p === sentPhoto ? null : p))
      if (sentPhoto && file.current?.files?.[0] === sentPhoto) file.current.value = ''
      await load()
    } catch (e2) { setErr(errorMessage(e2)) } finally { setBusy(false) }
  }
  const withdraw = async (mid) => {
    try { await chatApi.remove(pid, mid); await load() } catch (e2) { setErr(errorMessage(e2)) }
  }
  const fresh = (d) => Date.now() - new Date(d).getTime() < 15 * 60 * 1000

  const people = (data?.people || []).filter((p) => p.name)
  return (
    <section ref={box} id="chat" className="no-print mx-auto mt-6 max-w-[210mm] overflow-hidden rounded-2xl bg-white shadow-xl" aria-label="Messages about this case">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-3">
        <div>
          <h2 className="text-base font-bold text-slate-900">Messages about this case</h2>
          <p className="text-xs text-slate-500">{people.length ? `Between ${people.map((p) => p.name + (p.patient ? ' (patient)' : '')).join(', ')}` : 'Between the patient and the doctors on this case'}</p>
        </div>
        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-700"><Lock className="h-3 w-3" /> Only people on this case can read this</span>
      </header>
      <div ref={list} className="max-h-[420px] min-h-[120px] space-y-3 overflow-y-auto bg-slate-50 px-4 py-4">
        {!data && !err && <p className="text-sm text-slate-500">Loading messages…</p>}
        {data && data.messages.length === 0 && <p className="py-6 text-center text-sm text-slate-500">No messages yet. Ask a question or send a new photo of the spot.</p>}
        {data?.messages.map((m) => (
          <div key={m.id} className={`flex ${m.mine ? 'justify-end' : 'justify-start'}`}>
            <div className={`group max-w-[80%] rounded-2xl px-3.5 py-2.5 text-sm shadow-sm ${m.mine ? 'rounded-br-md bg-brand-600 text-white' : 'rounded-bl-md bg-white text-slate-800 ring-1 ring-slate-200'}`}>
              {!m.mine && <p className="mb-0.5 text-[11px] font-semibold text-slate-500">{m.sender.name}</p>}
              {m.has_photo && <div className="mb-1"><ChatPhoto pid={pid} mid={m.id} /></div>}
              {m.body && <p className="whitespace-pre-wrap break-words">{m.body}</p>}
              <p className={`mt-1 flex items-center gap-2 text-[10px] ${m.mine ? 'text-white/70' : 'text-slate-400'}`}>
                {time(m.created_at)}
                {m.mine && fresh(m.created_at) && <button type="button" onClick={() => withdraw(m.id)} className="inline-flex items-center gap-0.5 underline opacity-80 hover:opacity-100" title="Withdraw this message (possible for 15 minutes)"><Trash2 className="h-3 w-3" /> withdraw</button>}
              </p>
            </div>
          </div>
        ))}
      </div>
      {err && <p className="border-t border-red-100 bg-red-50 px-4 py-2 text-sm text-red-700" role="alert">{err}</p>}
      <form onSubmit={send} className="border-t border-slate-200 p-3">
        {preview && (
          <div className="mb-2 flex items-center gap-2">
            <img src={preview} alt="Photo to send" className="h-16 w-16 rounded-lg object-cover" />
            <button type="button" onClick={() => { setPhoto(null); if (file.current) file.current.value = '' }} className="text-xs font-medium text-slate-600 underline">Remove photo</button>
          </div>
        )}
        <div className="flex items-end gap-2">
          <input ref={file} type="file" accept="image/*" className="hidden" onChange={(e) => setPhoto(e.target.files?.[0] || null)} aria-label="Add a photo to the message" />
          <button type="button" onClick={() => file.current?.click()} className="flex h-10 w-10 flex-none items-center justify-center rounded-full text-slate-600 ring-1 ring-slate-300 hover:bg-slate-100" title="Add a photo" aria-label="Add a photo"><ImagePlus className="h-5 w-5" /></button>
          <textarea value={text} onChange={(e) => setText(e.target.value)} rows={1} maxLength={4000} placeholder="Write a message…" aria-label="Message"
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(e) } }}
            className="max-h-32 min-h-[40px] flex-1 resize-y rounded-2xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 outline-none focus:border-brand-600 focus:ring-2 focus:ring-brand-600/20" />
          <button type="submit" disabled={busy || (!text.trim() && !photo)} className="flex h-10 flex-none items-center gap-1.5 rounded-full bg-brand-600 px-4 text-sm font-semibold text-white disabled:opacity-40" aria-label="Send"><Send className="h-4 w-4" /> Send</button>
        </div>
        <p className="mt-1.5 text-[11px] text-slate-400">Photos are re-saved without location or camera data. E-mail and phone notifications never include the message. In an emergency, call your local emergency number.</p>
      </form>
    </section>
  )
}
