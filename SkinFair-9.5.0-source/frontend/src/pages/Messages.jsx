import VirtualList from '../components/VirtualList'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { AlertTriangle, ArrowLeft, Pencil, BellRing, CheckCheck, Info, Volume2, ImagePlus, Lock, MessageSquarePlus, MessagesSquare, Microscope, Search, Send, Stethoscope, Trash2, UserCheck, X } from 'lucide-react'
import Avatar from '../components/Avatar'
import { goBack } from '../components/BackButton'
import { Button, ClassBadge, Modal, PageHeader, Segmented } from '../components/ui'
import { useAuth } from '../context/AuthContext'
import { useToast } from '../context/ToastContext'
import api, { dmApi, errorMessage, mediaUrl } from '../utils/api'
import { liveState, useLiveEvent } from '../utils/live'
import { playTone } from '../utils/sound'
import { parseTime } from '../utils/clock'

// in-app links in a message ("/skin-analysis/<id>", "/report/<id>") open the analysis; everything else stays text
const APP_LINK = /(\/(?:skin-analysis|report)\/[0-9a-f-]{8,40})/g
function Body({ text }) {
  const parts = String(text).split(APP_LINK)
  return parts.map((t, i) => (i % 2 ? <Link key={i} to={t} className="font-semibold underline decoration-dotted underline-offset-2">{t.startsWith('/report') ? 'Open the report' : 'Open the skin-photo analysis'}</Link> : t))
}

const STAFF = ['clinician', 'admin', 'super_admin']
const URGENCY = {
  routine: ['Routine', 'bg-emerald-500/12 text-emerald-700 ring-emerald-500/25 dark:text-emerald-300'],
  soon: ['See a doctor soon', 'bg-amber-500/12 text-amber-700 ring-amber-500/25 dark:text-amber-300'],
  urgent: ['Urgent', 'bg-red-500/12 text-red-700 ring-red-500/25 dark:text-red-300'],
}
const ago = (d) => {
  const s = (Date.now() - new Date(d).getTime()) / 1000
  if (s < 60) return 'now'
  if (s < 3600) return `${Math.floor(s / 60)} min`
  if (s < 86400) return new Date(d).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  return new Date(d).toLocaleDateString([], { day: 'numeric', month: 'short' })
}
const clock = (d) => new Date(d).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
const dayLabel = (d) => {
  const x = new Date(d); const t = new Date()
  const y = new Date(); y.setDate(t.getDate() - 1)
  if (x.toDateString() === t.toDateString()) return 'Today'
  if (x.toDateString() === y.toDateString()) return 'Yesterday'
  return x.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })
}

function Photo({ uid, mid }) {
  const [url, setUrl] = useState(null)
  const [big, setBig] = useState(false)
  useEffect(() => {
    let u = null
    dmApi.photo(uid, mid).then((b) => { u = URL.createObjectURL(b); setUrl(u) }).catch(() => setUrl(''))
    return () => { if (u) URL.revokeObjectURL(u) }
  }, [uid, mid])
  if (url === null) return <div className="h-40 w-52 animate-pulse rounded-xl bg-subtle" />
  if (!url) return <p className="text-xs italic opacity-70">Photo unavailable</p>
  return (
    <>
      <button type="button" onClick={() => setBig(true)} className="block"><img src={url} alt="Photo in the conversation" className="max-h-60 max-w-full rounded-xl object-cover" /></button>
      {big && (
        <div className="fixed inset-0 z-[95] flex items-center justify-center bg-black/85 p-4" onClick={() => setBig(false)} role="dialog" aria-label="Photo">
          <img src={url} alt="Photo, full size" className="max-h-full max-w-full rounded-xl" />
          <button aria-label="Close" className="absolute right-4 top-4 rounded-full bg-white/90 p-2 text-slate-900"><X className="h-5 w-5" /></button>
        </div>
      )}
    </>
  )
}

function AnalysisCard({ a, compact }) {
  return (
    <Link to={`/report/${a.id}`} className={`flex items-center gap-3 rounded-2xl bg-surface/90 p-2 text-left text-ink ring-1 ring-line transition hover:ring-accent/50 ${compact ? '' : 'pr-4'}`}>
      <img src={mediaUrl(a.image_url)} alt="" className="h-12 w-12 flex-none rounded-xl object-cover" />
      <div className="min-w-0">
        <p className="flex items-center gap-1 text-[10.5px] font-bold uppercase tracking-wide text-muted"><Microscope className="h-3 w-3" /> AI analysis</p>
        <p className="truncate text-sm font-semibold">{a.class_name}</p>
        <p className="text-[11px] text-muted">{Math.round(a.confidence * 100)}% · {parseTime(a.created_at).toLocaleDateString()}</p>
      </div>
    </Link>
  )
}

function DiagnosisCard({ d }) {
  const [label, tone] = URGENCY[d.urgency] || URGENCY.routine
  return (
    <div className="w-[min(340px,72vw)] overflow-hidden rounded-2xl bg-surface text-ink shadow-card ring-1 ring-line">
      <div className="flex items-center gap-2 bg-accent px-3.5 py-2 text-white">
        <Stethoscope className="h-4 w-4" />
        <p className="text-xs font-bold uppercase tracking-wide">Clinician's diagnosis</p>
      </div>
      <div className="space-y-2 p-3.5">
        <p className="text-lg font-extrabold leading-tight">{d.condition}</p>
        <span className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-bold ring-1 ${tone}`}>{label}</span>
        {d.advice && <p className="whitespace-pre-wrap text-sm text-ink/90">{d.advice}</p>}
        {d.by && <p className="text-[11px] text-muted">by {d.by}</p>}
      </div>
    </div>
  )
}

const ALERT = {
  info: ['Notice', Info, 'from-sky-500 to-blue-600'],
  important: ['Important alert', BellRing, 'from-amber-400 to-orange-600'],
  urgent: ['Urgent alert', AlertTriangle, 'from-red-500 to-rose-700'],
}

function AlertCard({ a, body, mine }) {
  const [label, Icon, band] = ALERT[a.level] || ALERT.important
  return (
    <div className="w-[min(340px,72vw)] overflow-hidden rounded-2xl bg-surface text-ink shadow-card ring-1 ring-line">
      <div className={`flex items-center gap-2 bg-gradient-to-r ${band} px-3.5 py-2 text-white`}>
        <Icon className="h-4 w-4" />
        <p className="text-xs font-bold uppercase tracking-wide">{label}</p>
      </div>
      <div className="space-y-1.5 p-3.5">
        <p className="text-base font-extrabold leading-snug">{a.title}</p>
        {body && <p className="whitespace-pre-wrap text-sm text-ink/90">{body}</p>}
        <p className={`flex items-center gap-1 text-[11px] font-semibold ${a.ack_at ? 'text-emerald-600 dark:text-emerald-400' : 'text-muted'}`}>
          {a.ack_at ? <><CheckCheck className="h-3.5 w-3.5" /> Seen {parseTime(a.ack_at).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })}</> : mine ? 'Waiting for them to confirm…' : 'Not confirmed yet'}
        </p>
      </div>
    </div>
  )
}

function Bubble({ m, uid, onWithdraw, onEdit }) {
  const plain = (m.body && !m.alert) || m.has_photo
  return (
    <div className={`flex items-end gap-2 ${m.mine ? 'justify-end' : 'justify-start'}`}>
      {!m.mine && <Avatar name={m.sender.name} src={m.sender.avatar} size="h-7 w-7" className="mb-5 text-[10px]" />}
      <div className={`flex max-w-[78%] flex-col gap-1.5 ${m.mine ? 'items-end' : 'items-start'}`}>
        {!m.mine && <p className="px-1 text-[11px] font-semibold text-muted">{m.sender.name}{m.sender.staff ? ' · care team' : ''}</p>}
        {m.alert && <AlertCard a={m.alert} body={m.body} mine={m.mine} />}
        {m.diagnosis && <DiagnosisCard d={m.diagnosis} />}
        {m.prediction && <AnalysisCard a={m.prediction} />}
        {plain && (
          <div className={`rounded-[20px] px-3.5 py-2.5 text-[14.5px] leading-relaxed shadow-sm ${m.mine ? 'rounded-br-md bg-brand-600 text-white' : 'rounded-bl-md bg-surface text-ink ring-1 ring-line'}`}>
            {m.has_photo && <div className={m.body ? 'mb-1.5' : ''}><Photo uid={uid} mid={m.id} /></div>}
            {m.body && <p className="whitespace-pre-wrap break-words"><Body text={m.body} /></p>}
          </div>
        )}
        <p className="flex items-center gap-2 px-1 text-[10.5px] text-muted">
          {clock(m.created_at)}{m.mine && <CheckCheck className="h-3 w-3" />}
          {m.edited_at && <span className="italic">edited</span>}
          {m.can_edit && m.body && !m.alert && <button type="button" onClick={() => onEdit(m)} className="inline-flex items-center gap-0.5 hover:text-ink" title="Edit this message"><Pencil className="h-3 w-3" /> edit</button>}
          {(m.can_delete ?? m.mine) && <button type="button" onClick={() => onWithdraw(m)} className="inline-flex items-center gap-0.5 hover:text-red-500" title={m.mine ? 'Withdraw this message' : 'Delete this message (super admin)'}><Trash2 className="h-3 w-3" /> delete</button>}
        </p>
      </div>
    </div>
  )
}

function DiagnoseModal({ open, onClose, analyses, onSend }) {
  const [f, setF] = useState({ condition: '', urgency: 'routine', advice: '', analysis: '' })
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (open) setF({ condition: analyses?.[0]?.class_name || '', urgency: 'routine', advice: '', analysis: analyses?.[0]?.id || '' }) }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  const submit = async () => {
    setBusy(true)
    try { await onSend(f); onClose() } finally { setBusy(false) }
  }
  return (
    <Modal open={open} onClose={onClose} title="Send a diagnosis"
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={submit} disabled={busy || f.condition.trim().length < 2}><Stethoscope className="h-4 w-4" /> Send diagnosis</Button></>}>
      <div className="space-y-4">
        {analyses?.length > 0 && (
          <div>
            <p className="mb-1.5 text-xs font-bold uppercase tracking-wide text-muted">About this analysis</p>
            <div className="flex gap-2 overflow-x-auto pb-1">
              <button type="button" onClick={() => setF({ ...f, analysis: '' })} className={`flex-none rounded-2xl px-3 py-2 text-xs font-semibold ring-1 ${!f.analysis ? 'bg-brand-600 text-white ring-accent' : 'text-ink ring-line'}`}>None</button>
              {analyses.map((a) => (
                <button type="button" key={a.id} onClick={() => setF({ ...f, analysis: a.id, condition: f.condition || a.class_name })}
                  className={`flex flex-none items-center gap-2 rounded-2xl p-1.5 pr-3 text-left ring-2 ${f.analysis === a.id ? 'ring-accent' : 'ring-transparent hover:ring-line'}`}>
                  <img src={mediaUrl(a.image_url)} alt="" className="h-10 w-10 rounded-xl object-cover" />
                  <span><span className="block text-xs font-semibold text-ink">{a.class_name}</span><span className="block text-[10.5px] text-muted">{parseTime(a.created_at).toLocaleDateString()}</span></span>
                </button>
              ))}
            </div>
          </div>
        )}
        <label className="block">
          <span className="mb-1.5 block text-xs font-bold uppercase tracking-wide text-muted">Condition</span>
          <input value={f.condition} onChange={(e) => setF({ ...f, condition: e.target.value })} maxLength={120} placeholder="e.g. Benign mole"
            className="w-full rounded-2xl border border-line bg-surface px-3.5 py-2.5 text-sm text-ink outline-none focus:border-accent focus:ring-2 focus:ring-accent/20" />
        </label>
        <div>
          <span className="mb-1.5 block text-xs font-bold uppercase tracking-wide text-muted">Urgency</span>
          <Segmented value={f.urgency} onChange={(v) => setF({ ...f, urgency: v })} size="md" options={Object.entries(URGENCY).map(([v, [l]]) => [v, l])} />
        </div>
        <label className="block">
          <span className="mb-1.5 block text-xs font-bold uppercase tracking-wide text-muted">Advice for the patient</span>
          <textarea value={f.advice} onChange={(e) => setF({ ...f, advice: e.target.value })} rows={4} maxLength={2000} placeholder="What to do next, treatment, when to check again…"
            className="w-full rounded-2xl border border-line bg-surface px-3.5 py-2.5 text-sm text-ink outline-none focus:border-accent focus:ring-2 focus:ring-accent/20" />
        </label>
      </div>
    </Modal>
  )
}

function AlertModal({ open, onClose, name, analyses, onSend }) {
  const [f, setF] = useState({ level: 'important', title: '', body: '', analysis: '' })
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (open) setF({ level: 'important', title: '', body: '', analysis: '' }) }, [open])
  const submit = async () => { setBusy(true); try { if (await onSend(f)) onClose() } finally { setBusy(false) } }
  return (
    <Modal open={open} onClose={onClose} title={`Alert ${name || ''}`}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={submit} disabled={busy || f.title.trim().length < 2} className={f.level === 'urgent' ? '!bg-red-600 hover:!bg-red-700' : ''}><BellRing className="h-4 w-4" /> Send alert</Button></>}>
      <div className="space-y-4">
        <p className="text-sm text-muted">Their app shows the alert full screen with a tone, even if they are on another page. Urgent alerts keep ringing until they confirm, and are also e-mailed. You see when they confirm.</p>
        <div>
          <span className="mb-1.5 block text-xs font-bold uppercase tracking-wide text-muted">Level</span>
          <div className="grid grid-cols-3 gap-2">
            {Object.entries(ALERT).map(([k, [l, Icon, band]]) => (
              <button key={k} type="button" onClick={() => { setF({ ...f, level: k }); playTone(k) }}
                className={`flex flex-col items-center gap-1.5 rounded-2xl p-3 text-xs font-bold ring-2 transition ${f.level === k ? 'ring-accent' : 'ring-line hover:ring-muted/40'}`}>
                <span className={`flex h-10 w-10 items-center justify-center rounded-2xl bg-gradient-to-br text-white ${band}`}><Icon className="h-5 w-5" /></span>
                <span className="text-ink">{l.replace(' alert', '')}</span>
                <span className="inline-flex items-center gap-1 font-medium text-muted"><Volume2 className="h-3 w-3" /> tap to hear</span>
              </button>
            ))}
          </div>
        </div>
        <label className="block">
          <span className="mb-1.5 block text-xs font-bold uppercase tracking-wide text-muted">Title</span>
          <input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} maxLength={120} placeholder="e.g. Rare case found: please contact us today"
            className="w-full rounded-2xl border border-line bg-surface px-3.5 py-2.5 text-sm text-ink outline-none focus:border-accent focus:ring-2 focus:ring-accent/20" />
        </label>
        <label className="block">
          <span className="mb-1.5 block text-xs font-bold uppercase tracking-wide text-muted">Details (optional)</span>
          <textarea value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} rows={3} maxLength={2000} placeholder="What they should do now"
            className="w-full rounded-2xl border border-line bg-surface px-3.5 py-2.5 text-sm text-ink outline-none focus:border-accent focus:ring-2 focus:ring-accent/20" />
        </label>
        {analyses?.length > 0 && (
          <div>
            <p className="mb-1.5 text-xs font-bold uppercase tracking-wide text-muted">About this analysis (optional)</p>
            <div className="flex gap-2 overflow-x-auto pb-1">
              <button type="button" onClick={() => setF({ ...f, analysis: '' })} className={`flex-none rounded-2xl px-3 py-2 text-xs font-semibold ring-1 ${!f.analysis ? 'bg-brand-600 text-white ring-accent' : 'text-ink ring-line'}`}>None</button>
              {analyses.map((a) => (
                <button type="button" key={a.id} onClick={() => setF({ ...f, analysis: a.id })} className={`flex flex-none items-center gap-2 rounded-2xl p-1.5 pr-3 text-left ring-2 ${f.analysis === a.id ? 'ring-accent' : 'ring-transparent hover:ring-line'}`}>
                  <img src={mediaUrl(a.image_url)} alt="" className="h-10 w-10 rounded-xl object-cover" />
                  <span className="text-xs font-semibold text-ink">{a.class_name}</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </Modal>
  )
}

function NewChatModal({ open, onClose, onPick }) {
  const [q, setQ] = useState('')
  const [list, setList] = useState(null)
  useEffect(() => {
    if (!open) return undefined
    const t = setTimeout(() => dmApi.contacts(q).then(setList).catch(() => setList([])), 200)
    return () => clearTimeout(t)
  }, [q, open])
  useLiveEvent(['presence'], (ev) => setList((l) => l && l.map((u) => (u.id === ev.user ? { ...u, online: ev.online } : u))))
  return (
    <Modal open={open} onClose={onClose} title="New conversation">
      <div className="relative mb-3">
        <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
        <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search people by name or e-mail"
          className="w-full rounded-2xl border border-line bg-surface py-2.5 pl-10 pr-3 text-sm text-ink outline-none focus:border-accent" />
      </div>
      <div className="max-h-[50vh] space-y-1 overflow-y-auto">
        {list === null && <p className="p-3 text-sm text-muted">Searching…</p>}
        {list?.length === 0 && <p className="p-3 text-sm text-muted">Nobody found.</p>}
        {list?.map((u) => (
          <button key={u.id} type="button" onClick={() => onPick(u)} className="flex w-full items-center gap-3 rounded-2xl p-2.5 text-left hover:bg-subtle">
            <span className="relative"><Avatar name={u.name} src={u.avatar} size="h-10 w-10" />{u.online && <span className="absolute bottom-0 right-0 h-3 w-3 rounded-full bg-emerald-500 ring-2 ring-surface" />}</span>
            <span className="min-w-0"><span className="block truncate text-sm font-semibold text-ink">{u.name}</span><span className="block truncate text-xs text-muted">{u.email} · {u.role.replace('_', ' ')}</span></span>
          </button>
        ))}
      </div>
    </Modal>
  )
}

/** Admin: pass this conversation to one of the clinic's doctors (messages reach the admins first). */
function PassToDoctor({ uid, assigned, onDone }) {
  const toast = useToast()
  const [docs, setDocs] = useState(null)
  const [busy, setBusy] = useState(false)
  const load = () => { if (!docs) dmApi.doctors(uid).then(setDocs).catch(() => setDocs([])) }
  const pick = async (id) => {
    setBusy(true)
    try {
      const r = await dmApi.assign(uid, id)
      toast.success(r.assigned ? `Passed to ${r.assigned.name}` : 'Taken back by the admins', r.assigned ? 'They are told and see this conversation now.' : '')
      onDone?.()
    } catch (e) { toast.error('Could not assign', errorMessage(e)) } finally { setBusy(false) }
  }
  return (
    <label className="flex items-center gap-1.5 text-xs font-semibold text-muted" data-testid="pass-to-doctor">
      <UserCheck className="h-4 w-4 flex-none text-accent" />
      <span className="sr-only">Pass to a doctor</span>
      <select value={assigned?.id || ''} disabled={busy} onFocus={load} onMouseDown={load} onChange={(e) => pick(e.target.value)}
        className="input h-9 max-w-[11rem] py-0 text-xs" aria-label="Pass to a doctor">
        <option value="">{assigned ? 'Back to admins' : 'Pass to a doctor…'}</option>
        {assigned && !(docs || []).some((d) => d.id === assigned.id) && <option value={assigned.id}>{assigned.name}</option>}
        {(docs || []).map((d) => <option key={d.id} value={d.id}>{d.name}{d.online ? ' · online' : ''}</option>)}
      </select>
    </label>
  )
}

function Conversation({ uid, staff, onBack, onChanged }) {
  const toast = useToast()
  const { user } = useAuth()
  const [data, setData] = useState(null)
  const [err, setErr] = useState('')
  const [text, setText] = useState('')
  const [photo, setPhoto] = useState(null)
  const [attach, setAttach] = useState(null)
  const [busy, setBusy] = useState(false)
  const [diagnose, setDiagnose] = useState(false)
  const [alerting, setAlerting] = useState(false)
  const [picker, setPicker] = useState(false)
  const [typing, setTyping] = useState('')
  const list = useRef(null)
  const file = useRef(null)
  const lastTyping = useRef(0)
  const typingTimer = useRef(null)

  const load = useCallback(() => dmApi.conversation(uid).then((d) => { setData(d); setErr(''); onChanged?.(); window.dispatchEvent(new Event('skinfair:read')) }).catch((e) => setErr(errorMessage(e))), [uid]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setData(null); setAttach(null); setPhoto(null); load() }, [uid]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (list.current) list.current.scrollTop = list.current.scrollHeight }, [data?.messages?.length])
  useLiveEvent(['live.reconnected'], () => load())
  // green "online" dot: changes the moment the person connects or leaves
  useLiveEvent(['presence'], (ev) => setData((d) => (d?.user && d.user.id === ev.user ? { ...d, user: { ...d.user, online: ev.online } } : d)))
  // patients: a doctor came online or left: the care-team count is worked out again by the server
  const team = useRef(null)
  useLiveEvent(['presence'], (ev) => { if (!staff && ev.staff) { clearTimeout(team.current); team.current = setTimeout(load, 800) } })
  // safety net: while the live link is down, check for new messages every few seconds (only when the chat is visible)
  useEffect(() => {
    const t = setInterval(() => { if (!document.hidden && liveState() !== 'live') load() }, 5000)
    return () => clearInterval(t)
  }, [load])
  useLiveEvent(['dm.'], (ev) => {
    if (ev.thread !== uid) return
    if (ev.type === 'dm.alert' && !staff) return   // the alert itself shows full screen; the chat reloads after
    if (ev.type === 'dm.typing') {
      if (ev.by_id === String(user?.id)) return
      setTyping(ev.by || 'Someone'); clearTimeout(typingTimer.current); typingTimer.current = setTimeout(() => setTyping(''), 4000)
    } else { setTyping(''); load() }
  })
  const preview = useMemo(() => (photo ? URL.createObjectURL(photo) : null), [photo])
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview) }, [preview])

  const post = async (payload) => {
    setBusy(true)
    try { await dmApi.send(uid, payload); await load(); return true } catch (e) { toast.error('Not sent', errorMessage(e)); return false } finally { setBusy(false) }
  }
  const send = async (e) => {
    e?.preventDefault()
    if (!text.trim() && !photo && !attach) return
    const t = text, p = photo
    const ok = await post({ body: t.trim(), photo: p, predictionId: attach?.id })
    if (ok) { setText((x) => (x === t ? '' : x)); setPhoto(null); setAttach(null); if (file.current) file.current.value = '' }
  }
  const onType = (v) => {
    setText(v)
    if (Date.now() - lastTyping.current > 2500) { lastTyping.current = Date.now(); dmApi.typing(uid) }
  }
  const withdraw = async (m) => {
    if (!m.mine && !window.confirm(`Delete this message from ${m.sender.name}? Everyone in the conversation stops seeing it.`)) return
    try { await dmApi.remove(uid, m.id); await load() } catch (e) { toast.error('Could not delete', errorMessage(e)) }
  }
  const [editing, setEditing] = useState(null)   // { m, text }
  const saveEdit = async () => {
    try { await api.patch(`/messages/${uid}/${editing.m.id}`, { body: editing.text }); setEditing(null); await load(); toast.success('Message edited') }
    catch (e) { toast.error('Not saved', errorMessage(e)) }
  }

  const u = data?.user
  const groups = useMemo(() => {
    const out = []
    for (const m of data?.messages || []) {
      const d = dayLabel(m.created_at)
      if (!out.length || out[out.length - 1].day !== d) out.push({ day: d, items: [] })
      out[out.length - 1].items.push(m)
    }
    return out
  }, [data])

  return (
    <section className="flex h-full min-h-0 flex-col" aria-label="Conversation">
      <header className="flex flex-none items-center gap-3 border-b border-line px-4 py-3">
        {onBack && <button type="button" onClick={onBack} className="icon-btn -ml-1 rounded-full p-2 text-ink hover:bg-subtle lg:hidden" aria-label="Back to conversations"><ArrowLeft className="h-5 w-5" /></button>}
        {staff ? (
          <>
            <span className="relative"><Avatar name={u?.name} src={u?.avatar} size="h-11 w-11" />{u?.online && <span className="absolute bottom-0 right-0 h-3 w-3 rounded-full bg-emerald-500 ring-2 ring-surface" />}</span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-base font-bold text-ink">{u?.name || '…'}</p>
              <p className="truncate text-xs text-muted">{typing ? <span className="font-semibold text-accent">typing…</span> : u ? `${u.online ? 'Online now' : 'Offline'} · ${u.role.replace('_', ' ')} · ${u.email}` : ''}</p>
              {data?.assigned && !data?.can_assign && <p className="truncate text-[11px] font-semibold text-accent">Assigned to {data.assigned.name}</p>}
            </div>
            {data?.can_assign && u?.role === 'patient' && <PassToDoctor uid={uid} assigned={data.assigned} onDone={load} />}
            {u && u.id !== String(user?.id) && <Button size="sm" variant="secondary" onClick={() => setAlerting(true)} disabled={!data}><BellRing className="h-4 w-4 text-red-500" /><span className="hidden sm:inline">Alert</span></Button>}
            <Button size="sm" onClick={() => setDiagnose(true)} disabled={!data}><Stethoscope className="h-4 w-4" /><span className="hidden sm:inline">Diagnose</span></Button>
          </>
        ) : (
          <>
            <span className="relative flex h-11 w-11 items-center justify-center rounded-full bg-brand-600 text-white"><Stethoscope className="h-5 w-5" />{data?.team_online > 0 && <span className="absolute bottom-0 right-0 h-3 w-3 rounded-full bg-emerald-500 ring-2 ring-surface" />}</span>
            <div className="min-w-0 flex-1">
              <p className="text-base font-bold text-ink">Your care team</p>
              <p className="text-xs text-muted" data-testid="team-online">{typing ? <span className="font-semibold text-accent">{typing} is typing…</span> : data?.team_online > 0 ? <span className="font-semibold text-emerald-600 dark:text-emerald-400">{data.team_online === 1 ? 'A doctor is online now' : `${data.team_online} of the care team online now`}</span> : data?.assigned ? `${data.assigned.name} answers your messages` : 'An admin reads first and passes it to a doctor'}</p>
            </div>
          </>
        )}
      </header>

      <div ref={list} className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain bg-subtle/40 px-4 py-4">
        {!data && !err && <div className="space-y-3">{[0, 1, 2].map((i) => <div key={i} className={`h-12 w-2/3 animate-pulse rounded-2xl bg-subtle ${i % 2 ? 'ml-auto' : ''}`} />)}</div>}
        {err && <p className="rounded-xl bg-red-500/10 p-3 text-sm text-red-600" role="alert">{err}</p>}
        {data && data.messages.length === 0 && (
          <div className="flex h-full flex-col items-center justify-center text-center">
            <span className="flex h-14 w-14 items-center justify-center rounded-3xl bg-accent-soft text-accent"><MessagesSquare className="h-7 w-7" /></span>
            <p className="mt-3 text-base font-bold text-ink">{staff ? `Start the conversation with ${u?.name}` : 'Ask your care team anything'}</p>
            <p className="mt-1 max-w-sm text-sm text-muted">{staff ? 'Write a message, share one of their analyses, or send a diagnosis.' : 'Send a question or a new photo of a spot. A doctor will reply here and you get a notification.'}</p>
          </div>
        )}
        {groups.map((g) => (
          <div key={g.day} className="space-y-3">
            <p className="mx-auto w-fit rounded-full bg-surface/90 px-3 py-1 text-[11px] font-semibold text-muted shadow-sm ring-1 ring-line backdrop-blur">{g.day}</p>
            {g.items.map((m) => <Bubble key={m.id} m={m} uid={uid} onWithdraw={withdraw} onEdit={(x) => setEditing({ m: x, text: x.body || '' })} />)}
          </div>
        ))}
      </div>

      <form onSubmit={send} className="flex-none border-t border-line bg-surface/80 p-3">
        {(preview || attach) && (
          <div className="mb-2 flex flex-wrap items-center gap-2">
            {preview && <span className="relative"><img src={preview} alt="Photo to send" className="h-14 w-14 rounded-xl object-cover" /><button type="button" onClick={() => { setPhoto(null); if (file.current) file.current.value = '' }} className="absolute -right-1.5 -top-1.5 rounded-full bg-ink p-0.5 text-surface" aria-label="Remove photo"><X className="h-3 w-3" /></button></span>}
            {attach && <span className="relative"><AnalysisCard a={attach} compact /><button type="button" onClick={() => setAttach(null)} className="absolute -right-1.5 -top-1.5 rounded-full bg-ink p-0.5 text-surface" aria-label="Remove analysis"><X className="h-3 w-3" /></button></span>}
          </div>
        )}
        {picker && data?.analyses?.length > 0 && (
          <div className="mb-2 flex gap-2 overflow-x-auto rounded-2xl bg-subtle p-2">
            {data.analyses.map((a) => (
              <button key={a.id} type="button" onClick={() => { setAttach(a); setPicker(false) }} className="flex flex-none items-center gap-2 rounded-xl bg-surface p-1.5 pr-3 text-left ring-1 ring-line hover:ring-accent">
                <img src={mediaUrl(a.image_url)} alt="" className="h-9 w-9 rounded-lg object-cover" />
                <span className="text-xs"><ClassBadge cls={a.class} /><span className="mt-0.5 block text-[10.5px] text-muted">{parseTime(a.created_at).toLocaleDateString()}</span></span>
              </button>
            ))}
          </div>
        )}
        <div className="flex items-end gap-2">
          <input ref={file} type="file" accept="image/*" className="hidden" onChange={(e) => setPhoto(e.target.files?.[0] || null)} aria-label="Add a photo" />
          <button type="button" onClick={() => file.current?.click()} className="flex h-11 w-11 flex-none items-center justify-center rounded-full text-ink ring-1 ring-line hover:bg-subtle" title="Add a photo" aria-label="Add a photo"><ImagePlus className="h-5 w-5" /></button>
          {staff && data?.analyses?.length > 0 && (
            <button type="button" onClick={() => setPicker((v) => !v)} className={`flex h-11 w-11 flex-none items-center justify-center rounded-full ring-1 ${picker ? 'bg-brand-600 text-white ring-accent' : 'text-ink ring-line hover:bg-subtle'}`} title="Share one of their analyses" aria-label="Share an analysis"><Microscope className="h-5 w-5" /></button>
          )}
          <textarea value={text} onChange={(e) => onType(e.target.value)} rows={1} maxLength={4000} placeholder="Write a message…" aria-label="Message"
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send() } }}
            className="max-h-32 min-h-[44px] flex-1 resize-none rounded-3xl border border-line bg-surface px-4 py-2.5 text-sm text-ink outline-none focus:border-accent focus:ring-2 focus:ring-accent/20" />
          <button type="submit" disabled={busy || (!text.trim() && !photo && !attach)} className="flex h-11 w-11 flex-none items-center justify-center rounded-full bg-brand-600 text-white shadow-glow transition active:scale-95 disabled:opacity-40" aria-label="Send"><Send className="h-5 w-5" /></button>
        </div>
        <p className="mt-1.5 hidden items-center gap-1 text-[10.5px] text-muted sm:flex"><Lock className="h-3 w-3" /> Private to you and the care team. Photos are re-saved without location data. In an emergency call your local emergency number.</p>
      </form>
      <Modal open={!!editing} onClose={() => setEditing(null)} title={editing && !editing.m.mine ? `Edit ${editing.m.sender.name}'s message` : 'Edit message'}
        footer={<><Button variant="secondary" onClick={() => setEditing(null)}>Cancel</Button><Button onClick={saveEdit} disabled={!editing?.text.trim()}><Pencil className="h-4 w-4" /> Save</Button></>}>
        <textarea value={editing?.text || ''} onChange={(e) => setEditing((x) => ({ ...x, text: e.target.value }))} rows={5} maxLength={4000} autoFocus
          className="w-full rounded-2xl border border-line bg-surface px-3.5 py-2.5 text-sm text-ink outline-none focus:border-accent focus:ring-2 focus:ring-accent/20" aria-label="Message text" />
        <p className="mt-2 text-xs text-muted">The message shows "edited". The change is recorded in the audit log.</p>
      </Modal>
      {staff && <AlertModal open={alerting} onClose={() => setAlerting(false)} name={u?.name} analyses={data?.analyses}
        onSend={async (f) => {
          try { await dmApi.alert(uid, { level: f.level, title: f.title.trim(), body: f.body.trim() || null, prediction_id: f.analysis || null }); await load(); toast.success('Alert sent', u?.online ? 'They are online: it is ringing on their screen now.' : 'They will see it the moment they open the app (and get a notification).'); return true } catch (e) { toast.error('Alert not sent', errorMessage(e)); return false }
        }} />}
      {staff && <DiagnoseModal open={diagnose} onClose={() => setDiagnose(false)} analyses={data?.analyses}
        onSend={(f) => post({ predictionId: f.analysis || undefined, diagnosis: { condition: f.condition.trim(), urgency: f.urgency, advice: f.advice.trim() } })} />}
    </section>
  )
}

/** Messages: staff see every conversation of the clinic (inbox on the left, chat on the right) and can diagnose;
 *  everyone else has one conversation with their care team. */
export default function Messages() {
  const { user } = useAuth()
  const nav = useNavigate()
  const staff = STAFF.includes(user?.role)
  const [params, setParams] = useSearchParams()
  const sel = params.get('u') || (staff ? '' : user?.id)
  const [threads, setThreads] = useState(null)
  const [q, setQ] = useState('')
  const [newChat, setNewChat] = useState(false)
  const load = useCallback(() => { if (staff) dmApi.threads().then(setThreads).catch(() => setThreads([])) }, [staff])
  useEffect(() => { load() }, [load])
  useLiveEvent(['dm.message', 'dm.deleted', 'dm.edited', 'live.reconnected'], () => load())
  useLiveEvent(['presence'], (ev) => setThreads((list) => list && list.map((t) => (t.user.id === ev.user ? { ...t, user: { ...t.user, online: ev.online } } : t))))
  useEffect(() => {
    const t = setInterval(() => { if (!document.hidden && liveState() !== 'live') load() }, 10000)
    return () => clearInterval(t)
  }, [load])
  const open = (id) => setParams(id ? { u: id } : {})
  const shown = (threads || []).filter((t) => !q || `${t.user.name} ${t.user.email}`.toLowerCase().includes(q.toLowerCase()))

  if (!staff) {
    return (
      <div className="animate-fadein">
        <div className="hidden lg:block"><PageHeader eyebrow="Care team" title="Messages" subtitle="Talk to the doctors of your clinic. You get a notification on your phone and computer when they reply." /></div>
        <div className="-mx-1 overflow-hidden rounded-3xl bg-surface shadow-card ring-1 ring-black/[.04] lg:mx-0 h-[calc(100dvh-178px-var(--sat,0px)-var(--sab,0px))] lg:h-[max(480px,calc(100dvh-318px))]">
          <Conversation uid={user.id} staff={false} onBack={() => goBack(nav)} />
        </div>
      </div>
    )
  }
  return (
    <div className="animate-fadein">
      <div className="hidden lg:block"><PageHeader eyebrow="Care team" title="Messages" subtitle="Chat with patients and colleagues, share their analyses and send a diagnosis. Everyone is notified live on their phone and computer.">
        <Button onClick={() => setNewChat(true)}><MessageSquarePlus className="h-4 w-4" /> New conversation</Button>
      </PageHeader></div>
      <div className="-mx-1 grid overflow-hidden rounded-3xl bg-surface shadow-card ring-1 ring-black/[.04] lg:mx-0 lg:grid-cols-[340px_minmax(0,1fr)] h-[calc(100dvh-178px-var(--sat,0px)-var(--sab,0px))] lg:h-[max(480px,calc(100dvh-318px))]">
        <aside className={`min-h-0 flex-col border-line lg:flex lg:border-r ${sel ? 'hidden' : 'flex'}`} aria-label="Conversations">
          <div className="flex-none p-3">
            <div className="flex items-center gap-2"><button type="button" onClick={() => goBack(nav)} aria-label="Back" className="flex h-10 w-10 flex-none items-center justify-center rounded-full text-ink ring-1 ring-line lg:hidden"><ArrowLeft className="h-5 w-5" /></button><div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search conversations" aria-label="Search conversations"
                className="w-full rounded-2xl border border-line bg-subtle/60 py-2.5 pl-10 pr-3 text-sm text-ink outline-none focus:border-accent" />
            </div><button type="button" onClick={() => setNewChat(true)} aria-label="New conversation" className="flex h-10 w-10 flex-none items-center justify-center rounded-full bg-brand-600 text-white lg:hidden"><MessageSquarePlus className="h-5 w-5" /></button></div>
          </div>
          <div className="min-h-0 flex-1 flex flex-col px-2 pb-3">
            {threads === null && [0, 1, 2, 3].map((i) => <div key={i} className="m-1 h-16 animate-pulse rounded-2xl bg-subtle" />)}
            {threads?.length === 0 && (
              <div className="p-6 text-center">
                <MessagesSquare className="mx-auto h-8 w-8 text-muted" />
                <p className="mt-2 text-sm font-semibold text-ink">No conversations yet</p>
                <p className="mt-1 text-xs text-muted">Patients' questions appear here. Or start one.</p>
              </div>
            )}
            {/* 10.0: only the conversations on screen are drawn (smooth with thousands) */}
            <VirtualList items={shown} estimate={76} getKey={(t) => t.user.id} className="min-h-0 flex-1" testid="thread-list" render={(t) => (
              <div className="pb-0.5">
              <button type="button" onClick={() => open(t.user.id)}
                className={`flex w-full items-center gap-3 rounded-2xl p-2.5 text-left transition ${sel === t.user.id ? 'bg-accent-soft' : 'hover:bg-subtle'}`}>
                <span className="relative flex-none"><Avatar name={t.user.name} src={t.user.avatar} size="h-12 w-12" />{t.user.online && <span className="absolute bottom-0 right-0 h-3.5 w-3.5 rounded-full bg-emerald-500 ring-2 ring-surface" />}</span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline justify-between gap-2">
                    <span className={`truncate text-sm text-ink ${t.unread ? 'font-extrabold' : 'font-semibold'}`}>{t.user.name}</span>
                    <span className={`flex-none text-[11px] ${t.unread ? 'font-bold text-accent' : 'text-muted'}`}>{ago(t.last_at)}</span>
                  </span>
                  <span className="mt-0.5 flex items-center justify-between gap-2">
                    <span className={`truncate text-xs ${t.unread ? 'font-semibold text-ink' : 'text-muted'}`}>{t.from_me ? 'You: ' : ''}{t.preview}</span>
                    {t.unread > 0 && <span className="flex h-5 min-w-5 flex-none items-center justify-center rounded-full bg-brand-600 px-1.5 text-[11px] font-bold text-white">{t.unread}</span>}
                  </span>
                  {t.user.role === 'patient' && <span className={`mt-1 inline-flex max-w-full items-center gap-1 truncate rounded-full px-2 py-0.5 text-[10px] font-bold ${t.assigned ? 'bg-accent/10 text-accent' : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'}`}>{t.assigned ? `→ ${t.assigned.name}` : 'Needs a doctor'}</span>}
                </span>
              </button>
              </div>
            )} />
          </div>
        </aside>
        <div className={`min-h-0 ${sel ? 'block' : 'hidden lg:block'}`}>
          {sel ? <Conversation uid={sel} staff onBack={() => open('')} onChanged={load} /> : (
            <div className="flex h-full flex-col items-center justify-center p-8 text-center">
              <span className="flex h-16 w-16 items-center justify-center rounded-3xl bg-accent-soft text-accent"><MessagesSquare className="h-8 w-8" /></span>
              <p className="mt-4 text-lg font-bold text-ink">Pick a conversation</p>
              <p className="mt-1 max-w-sm text-sm text-muted">Reply to patients, share an analysis with them, or send a diagnosis with urgency and advice.</p>
              <Button className="mt-4" variant="secondary" onClick={() => setNewChat(true)}><MessageSquarePlus className="h-4 w-4" /> New conversation</Button>
            </div>
          )}
        </div>
      </div>
      <NewChatModal open={newChat} onClose={() => setNewChat(false)} onPick={(u) => { setNewChat(false); open(u.id) }} />
    </div>
  )
}
