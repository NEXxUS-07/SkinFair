import { useEffect, useState } from 'react'
import { BellRing, CheckCircle2, Copy, Link2, Loader2, MessagesSquare, Send, Share2, Stethoscope, Trash2, UserRoundSearch } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { useToast } from '../context/ToastContext'
import api, { dmApi, errorMessage, reviewApi, shareApi } from '../utils/api'
import { isNative, nativeShare } from '../utils/native'
import { CLASS_META, fmtDate } from '../utils/classes'
import { Badge, Button } from './ui'

export const REVIEW_TONE = { pending: 'neutral', confirmed: 'green', corrected: 'amber', inconclusive: 'neutral' }
export const REVIEW_LABEL = { pending: 'Not reviewed', confirmed: 'Confirmed', corrected: 'Corrected', inconclusive: 'Inconclusive' }

/** A doctor records whether the model was right. Feeds the performance dashboard. */
export function ReviewPanel({ predictionId, predicted, onChange }) {
  const { user } = useAuth()
  const toast = useToast()
  const [rv, setRv] = useState(null)
  const [f, setF] = useState({ status: 'confirmed', reviewed_class: '', source: 'clinical', note: '' })
  const [busy, setBusy] = useState(false)
  const canReview = ['clinician', 'admin', 'super_admin'].includes(user?.role)
  useEffect(() => { reviewApi.get(predictionId).then((r) => { setRv(r); if (r.status !== 'pending') setF({ status: r.status, reviewed_class: r.reviewed_class || '', source: r.source || 'clinical', note: r.note || '' }) }).catch(() => {}) }, [predictionId])
  const save = async () => {
    setBusy(true)
    try {
      const r = await reviewApi.save(predictionId, { ...f, reviewed_class: f.status === 'corrected' ? f.reviewed_class : null })
      setRv(r); onChange?.(r); toast.success('Review saved', REVIEW_LABEL[r.status])
    } catch (e) { toast.error('Could not save review', errorMessage(e)) } finally { setBusy(false) }
  }
  if (!rv) return null
  return (
    <div className="space-y-3 text-sm">
      <p className="flex flex-wrap items-center gap-2"><Badge tone={REVIEW_TONE[rv.status]}>{REVIEW_LABEL[rv.status]}</Badge>
        {rv.reviewer && <span className="text-xs text-muted">by {rv.reviewer} · {fmtDate(rv.reviewed_at)}{rv.source ? ` · ${rv.source}` : ''}</span>}</p>
      {!canReview ? <p className="text-xs text-muted">Only clinicians can review analyses.</p> : (
        <>
          <div className="flex flex-wrap gap-2">
            {[['confirmed', 'Model is right'], ['corrected', 'Different diagnosis'], ['inconclusive', 'Inconclusive']].map(([v, l]) => (
              <button key={v} onClick={() => setF({ ...f, status: v })} className={`rounded-full px-3 py-1.5 text-xs font-medium ring-1 ${f.status === v ? 'bg-accent-soft text-accent ring-brand-500' : 'text-ink2 ring-line hover:bg-subtle'}`}>{l}</button>
            ))}
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            {f.status === 'corrected' && (
              <select className="input" aria-label="Correct diagnosis" value={f.reviewed_class} onChange={(e) => setF({ ...f, reviewed_class: e.target.value })}>
                <option value="">Correct diagnosis…</option>
                {Object.entries(CLASS_META).filter(([k]) => k !== predicted).map(([k, m]) => <option key={k} value={k}>{m.full}</option>)}
              </select>
            )}
            <select className="input" aria-label="How was it established" value={f.source} onChange={(e) => setF({ ...f, source: e.target.value })}>
              <option value="clinical">Clinical examination</option><option value="dermoscopy">Dermoscopy</option>
              <option value="histopathology">Histopathology (biopsy)</option><option value="follow_up">Follow-up</option>
            </select>
          </div>
          <textarea className="input min-h-[60px]" placeholder="Note (optional)" maxLength={2000} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} />
          <Button size="sm" onClick={save} disabled={busy || (f.status === 'corrected' && !f.reviewed_class)}>{busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Stethoscope className="h-3.5 w-3.5" />} Save review</Button>
        </>
      )}
    </div>
  )
}

/** Expiring, revocable read-only link to the report, with an optional password. */
export function SecureShare({ predictionId }) {
  const toast = useToast()
  const [links, setLinks] = useState([])
  const [f, setF] = useState({ expires_hours: 72, password: '', include_patient: false })
  const [created, setCreated] = useState(null)
  const [busy, setBusy] = useState(false)
  const load = () => shareApi.list(predictionId).then(setLinks).catch(() => {})
  useEffect(() => { load() }, [predictionId]) // eslint-disable-line react-hooks/exhaustive-deps
  const create = async () => {
    setBusy(true)
    try {
      const r = await shareApi.create(predictionId, { ...f, password: f.password || null })
      const url = `${window.location.origin}/s/${r.token}`
      setCreated(url); setF({ ...f, password: '' }); load()
      try { await navigator.clipboard.writeText(url); toast.success('Link created and copied') } catch { toast.success('Link created') }
    } catch (e) { toast.error('Could not create link', errorMessage(e)) } finally { setBusy(false) }
  }
  const revoke = async (id) => { try { await shareApi.revoke(id); load(); toast.success('Link revoked') } catch (e) { toast.error('Could not revoke', errorMessage(e)) } }
  return (
    <div className="space-y-3 text-sm">
      <div className="grid gap-2 sm:grid-cols-[150px_minmax(0,1fr)]">
        <select className="input" aria-label="Link valid for" value={f.expires_hours} onChange={(e) => setF({ ...f, expires_hours: Number(e.target.value) })}>
          {[[1, '1 hour'], [24, '1 day'], [72, '3 days'], [168, '1 week'], [720, '30 days']].map(([v, l]) => <option key={v} value={v}>Valid {l}</option>)}
        </select>
        <input className="input" type="text" autoComplete="off" placeholder="Password (optional)" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />
      </div>
      <label className="flex items-center gap-2 text-xs text-ink2"><input type="checkbox" className="h-4 w-4 accent-brand-600" checked={f.include_patient} onChange={(e) => setF({ ...f, include_patient: e.target.checked })} /> Include patient details (reference, age, sex, site, notes)</label>
      <Button size="sm" onClick={create} disabled={busy || (f.password && f.password.length < 4)}>{busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Link2 className="h-3.5 w-3.5" />} Create secure link</Button>
      {created && (
        <div className="flex items-center gap-2 rounded-xl bg-subtle p-2">
          <code className="min-w-0 flex-1 truncate text-xs text-ink">{created}</code>
          <button onClick={() => navigator.clipboard?.writeText(created)} aria-label="Copy link" className="rounded-lg p-1.5 hover:bg-line/60"><Copy className="h-3.5 w-3.5" /></button>
        </div>
      )}
      {links.length > 0 && (
        <ul className="divide-y divide-line rounded-xl ring-1 ring-line">
          {links.map((l) => (
            <li key={l.id} className="flex items-center justify-between gap-2 px-3 py-2 text-xs">
              <span className="flex flex-wrap items-center gap-1.5 text-ink2">
                <Badge tone={l.state === 'active' ? 'green' : 'neutral'}>{l.state}</Badge>
                until {fmtDate(l.expires_at)} · {l.views} view{l.views === 1 ? '' : 's'}{l.password ? ' · password' : ''}
              </span>
              {l.state === 'active' && <button onClick={() => revoke(l.id)} className="inline-flex items-center gap-1 font-semibold text-red-600 hover:underline dark:text-red-400"><Trash2 className="h-3 w-3" /> Revoke</button>}
            </li>
          ))}
        </ul>
      )}
      <p className="flex items-center gap-1.5 text-xs text-muted"><CheckCircle2 className="h-3.5 w-3.5" /> Anyone with the link can view the report until it expires. Every view is logged.</p>
    </div>
  )
}


/** The address a person outside the clinic can open: the internet link when there is one, else this address. */
async function publicBase() {
  const here = window.location.origin
  const local = /\/\/(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(here) || isNative
  if (!local) return here
  try {
    const { urls } = (await api.get('/connect-info', { timeout: 8000 })).data
    return urls.find((u) => u.startsWith('https://')) || urls[0] || here
  } catch { return here }
}

const URGENCY = { routine: ['Routine', 'neutral'], soon: ['See soon', 'amber'], urgent: ['Urgent', 'red'] }

/**
 * Teledermatology: ask a specialist outside the clinic (no account needed) for an opinion. The link shows the
 * photos, the AI result and earlier photos of the same spot; their answer comes back here and you are told.
 */
export function SpecialistConsult({ predictionId, predicted }) {
  const { user } = useAuth()
  const toast = useToast()
  const [links, setLinks] = useState([])
  const [f, setF] = useState({ specialist_name: '', specialist_email: '', question: '', expires_hours: 168, password: '', include_patient: true })
  const [created, setCreated] = useState(null)
  const [busy, setBusy] = useState(false)
  const load = () => shareApi.list(predictionId).then((l) => setLinks(l.filter((x) => x.purpose === 'consult'))).catch(() => {})
  useEffect(() => { load() }, [predictionId]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!['clinician', 'admin', 'super_admin'].includes(user?.role)) return null
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value })
  const create = async () => {
    setBusy(true)
    try {
      const link_base = await publicBase()
      const r = await shareApi.create(predictionId, { ...f, purpose: 'consult', password: f.password || null,
        specialist_email: f.specialist_email.trim() || null, link_base })
      const url = r.url || `${link_base}/s/${r.token}`
      setCreated(url); load()
      try { await navigator.clipboard.writeText(url) } catch { /* not allowed */ }
      toast.success('Consult link created', f.specialist_email ? 'E-mailed to the specialist and copied.' : 'Copied: send it to the specialist.')
    } catch (e) { toast.error('Could not create the link', errorMessage(e)) } finally { setBusy(false) }
  }
  const applyReview = async (o) => {
    try {
      const agree = o.diagnosis === predicted
      await reviewApi.save(predictionId, { status: agree ? 'confirmed' : o.diagnosis === 'other' ? 'inconclusive' : 'corrected',
        reviewed_class: agree || o.diagnosis === 'other' ? null : o.diagnosis, source: 'clinical',
        note: `Specialist opinion (${o.name}): ${o.diagnosis_label}${o.advice ? `. ${o.advice}` : ''}`.slice(0, 2000) })
      toast.success('Saved as the doctor review')
    } catch (e) { toast.error('Not saved', errorMessage(e)) }
  }
  return (
    <div className="space-y-3 text-sm">
      {links.filter((l) => l.opinion).map((l) => {
        const o = l.opinion
        const [ul, ut] = URGENCY[o.urgency] || URGENCY.routine
        return (
          <div key={l.id} className="rounded-2xl bg-accent-soft/60 p-3 ring-1 ring-brand-500/30" data-testid="specialist-opinion">
            <p className="flex flex-wrap items-center gap-2 font-bold text-ink"><UserRoundSearch className="h-4 w-4 text-accent" /> {o.name}: {o.diagnosis_label}
              <Badge tone={ut}>{ul}</Badge>{o.agrees_with_ai ? <Badge tone="green">Agrees with the AI</Badge> : <Badge tone="amber">Differs from the AI</Badge>}</p>
            {o.diagnosis_text && <p className="mt-1 text-ink2">{o.diagnosis_text}</p>}
            {o.advice && <p className="mt-1 whitespace-pre-line text-ink2">{o.advice}</p>}
            <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted">Answered {fmtDate(l.answered_at)}
              <Button size="sm" variant="secondary" onClick={() => applyReview(o)}><Stethoscope className="h-3.5 w-3.5" /> Use as doctor review</Button></div>
          </div>
        )
      })}
      <div className="grid gap-2 sm:grid-cols-2">
        <input className="input" placeholder="Specialist's name" maxLength={120} value={f.specialist_name} onChange={set('specialist_name')} />
        <input className="input" type="email" placeholder="Their e-mail (optional: we send the link)" value={f.specialist_email} onChange={set('specialist_email')} />
      </div>
      <textarea className="input min-h-[60px]" maxLength={2000} placeholder="Your question, e.g. Excise or keep watching?" value={f.question} onChange={set('question')} />
      <div className="grid gap-2 sm:grid-cols-[150px_minmax(0,1fr)]">
        <select className="input" aria-label="Link valid for" value={f.expires_hours} onChange={(e) => setF({ ...f, expires_hours: Number(e.target.value) })}>
          {[[24, '1 day'], [72, '3 days'], [168, '1 week'], [720, '30 days']].map(([v, l]) => <option key={v} value={v}>Valid {l}</option>)}
        </select>
        <input className="input" type="text" autoComplete="off" placeholder="Password (optional, tell them separately)" value={f.password} onChange={set('password')} />
      </div>
      <label className="flex items-center gap-2 text-xs text-ink2"><input type="checkbox" className="h-4 w-4 accent-brand-600" checked={f.include_patient} onChange={set('include_patient')} /> Include age, sex, body site and notes</label>
      <Button size="sm" onClick={create} disabled={busy || (f.password && f.password.length < 4)}>{busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />} Ask a specialist</Button>
      {created && (
        <div className="flex items-center gap-2 rounded-xl bg-subtle p-2">
          <code className="min-w-0 flex-1 truncate text-xs text-ink">{created}</code>
          <button onClick={() => navigator.clipboard?.writeText(created)} aria-label="Copy link" className="rounded-lg p-1.5 hover:bg-line/60"><Copy className="h-3.5 w-3.5" /></button>
          {isNative && <button onClick={() => nativeShare({ title: 'Skin case for your opinion', text: 'Please review this skin case:', url: created })} aria-label="Share link" className="rounded-lg p-1.5 hover:bg-line/60"><Share2 className="h-3.5 w-3.5" /></button>}
        </div>
      )}
      {links.filter((l) => !l.opinion).length > 0 && (
        <ul className="divide-y divide-line rounded-xl ring-1 ring-line">
          {links.filter((l) => !l.opinion).map((l) => (
            <li key={l.id} className="flex items-center justify-between gap-2 px-3 py-2 text-xs">
              <span className="text-ink2"><Badge tone={l.state === 'active' ? 'accent' : 'neutral'}>{l.state === 'active' ? 'Waiting' : l.state}</Badge> {l.specialist_name || l.specialist_email || 'Specialist'} · {l.views} view{l.views === 1 ? '' : 's'} · until {fmtDate(l.expires_at)}</span>
              {l.state === 'active' && <button onClick={() => shareApi.revoke(l.id).then(load)} className="inline-flex items-center gap-1 font-semibold text-red-600 hover:underline dark:text-red-400"><Trash2 className="h-3 w-3" /> Cancel</button>}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** Care team, on a patient's analysis: message the patient about it, or send an alert (full screen with a tone on
 *  their phone and computer until they acknowledge it). Both arrive in real time. */
export function ContactPatient({ item }) {
  const { user } = useAuth()
  const toast = useToast()
  const [mode, setMode] = useState('message')
  const [text, setText] = useState('')
  const [alert, setAlert] = useState({ level: 'important', title: '' })
  const [busy, setBusy] = useState(false)
  const owner = item?.owner_id
  if (!owner || owner === user?.id || !['clinician', 'admin', 'super_admin'].includes(user?.role)) return null
  const send = async () => {
    setBusy(true)
    try {
      if (mode === 'message') {
        await dmApi.send(owner, { body: text.trim(), predictionId: item.id })
        toast.success('Message sent', 'They see it at once on their phone and computer.')
      } else {
        await dmApi.alert(owner, { level: alert.level, title: alert.title.trim(), body: text.trim() || null, prediction_id: item.id })
        toast.success('Alert sent', 'It stays on their screen until they acknowledge it.')
      }
      setText(''); setAlert({ ...alert, title: '' })
    } catch (e) { toast.error('Not sent', errorMessage(e)) } finally { setBusy(false) }
  }
  const ok = mode === 'message' ? text.trim().length > 0 : alert.title.trim().length >= 2
  return (
    <div className="space-y-3 text-sm" data-testid="contact-patient">
      <div className="flex items-center justify-between gap-2">
        <div className="inline-flex rounded-full bg-subtle p-1 text-xs font-semibold">
          {[['message', 'Message', MessagesSquare], ['alert', 'Alert', BellRing]].map(([k, l, I]) => (
            <button key={k} type="button" onClick={() => setMode(k)} aria-pressed={mode === k}
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 transition ${mode === k ? (k === 'alert' ? 'bg-red-600 text-white' : 'bg-brand-600 text-white') : 'text-ink2 hover:text-ink'}`}><I className="h-3.5 w-3.5" />{l}</button>
          ))}
        </div>
        <Link to={`/messages?u=${owner}`} className="text-xs font-semibold text-accent hover:underline">Open conversation</Link>
      </div>
      {mode === 'alert' && (
        <div className="grid gap-2 sm:grid-cols-[140px_minmax(0,1fr)]">
          <select className="input" aria-label="Alert level" value={alert.level} onChange={(e) => setAlert({ ...alert, level: e.target.value })}>
            <option value="info">Information</option><option value="important">Important</option><option value="urgent">Urgent</option>
          </select>
          <input className="input" maxLength={120} placeholder="Alert title, e.g. Please book a check-up" value={alert.title} onChange={(e) => setAlert({ ...alert, title: e.target.value })} />
        </div>
      )}
      <textarea className="input min-h-[70px]" maxLength={2000} value={text} onChange={(e) => setText(e.target.value)}
        placeholder={mode === 'message' ? `Message ${item.user_name || 'the patient'} about this analysis…` : 'Details (optional)'} />
      <Button size="sm" variant={mode === 'alert' ? 'danger' : 'primary'} onClick={send} disabled={busy || !ok}>
        {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : mode === 'alert' ? <BellRing className="h-3.5 w-3.5" /> : <Send className="h-3.5 w-3.5" />} {mode === 'alert' ? 'Send alert' : 'Send message'}</Button>
    </div>
  )
}
