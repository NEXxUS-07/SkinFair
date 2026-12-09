import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { AlertTriangle, CheckCircle2, History, Loader2, Lock, Send, ShieldCheck, Stethoscope } from 'lucide-react'
import Logo from '../components/Logo'
import { Badge, Button, Card, ClassBadge, Progress, RiskBadge } from '../components/ui'
import { errorMessage, mediaUrl, shareApi } from '../utils/api'
import { CLASS_META, fmtDate } from '../utils/classes'

/** Public read-only report opened from a secure share link (no account needed). */
export default function SharedReport() {
  const { token } = useParams()
  const [r, setR] = useState(null)
  const [state, setState] = useState('loading') // loading | password | error | ok
  const [msg, setMsg] = useState('')
  const [pw, setPw] = useState('')
  const [usedPw, setUsedPw] = useState(null)
  const open = async (password) => {
    setUsedPw(password || null)
    setState('loading')
    try { setR(await shareApi.open(token, password)); setState('ok') } catch (e) {
      const s = e?.response?.status
      setMsg(errorMessage(e)); setState(s === 401 ? 'password' : 'error')
    }
  }
  useEffect(() => { open() }, [token]) // eslint-disable-line react-hooks/exhaustive-deps
  const scores = r ? Object.entries(r.all_class_scores).sort((a, b) => b[1] - a[1]) : []
  return (
    <div className="min-h-screen bg-frame px-4 py-8">
      <div className="mx-auto max-w-3xl space-y-6">
        <div className="flex items-center justify-between"><Logo /><Badge tone="accent">{r?.purpose === 'consult' ? <><Stethoscope className="h-3 w-3" /> Request for your opinion</> : <><ShieldCheck className="h-3 w-3" /> Shared report</>}</Badge></div>
        {state === 'loading' && <div className="flex justify-center py-20"><Loader2 className="h-8 w-8 animate-spin text-accent" /></div>}
        {state === 'error' && <Card className="p-8 text-center"><AlertTriangle className="mx-auto h-8 w-8 text-amber-500" /><p className="mt-3 font-medium text-ink">{msg}</p><p className="mt-1 text-sm text-muted">Ask the person who shared it for a new link.</p></Card>}
        {state === 'password' && (
          <Card className="mx-auto max-w-sm p-6">
            <form onSubmit={(e) => { e.preventDefault(); open(pw) }} className="space-y-4">
              <p className="flex items-center gap-2 font-medium text-ink"><Lock className="h-4 w-4" /> This report is protected</p>
              <input className="input" type="password" autoFocus placeholder="Password" value={pw} onChange={(e) => setPw(e.target.value)} />
              {pw && msg && msg !== 'This report is protected by a password.' && <p className="text-sm text-red-600">{msg}</p>}
              <button className="w-full rounded-full bg-brand-600 py-2.5 text-sm font-medium text-white" disabled={!pw}>Open report</button>
            </form>
          </Card>
        )}
        {state === 'ok' && r?.purpose === 'consult' && (
          <Card className="p-5">
            <p className="text-xs font-bold uppercase tracking-wide text-accent">{r.shared_by || 'A colleague'} asks for your opinion{r.specialist_name ? `, ${r.specialist_name}` : ''}</p>
            <p className="mt-1 text-lg font-bold text-ink">{r.question || 'What is your diagnosis and advice?'}</p>
          </Card>
        )}
        {state === 'ok' && r && (
          <Card className="overflow-hidden">
            <div className="grid gap-0 md:grid-cols-2">
              <img src={mediaUrl(r.image_url)} alt="Lesion" className="aspect-square w-full object-cover" />
              {r.gradcam_image_url ? <img src={mediaUrl(r.gradcam_image_url)} alt="Model attention heatmap" className="aspect-square w-full object-cover" /> : <div className="bg-subtle" />}
            </div>
            <div className="space-y-5 p-6">
              <div className="flex flex-wrap items-center gap-2"><ClassBadge cls={r.predicted_class} size="lg" /><RiskBadge risk={r.risk_level} />
                {r.review?.status === 'confirmed' && <Badge tone="green">Confirmed by a doctor{r.review.source ? ` (${r.review.source})` : ''}</Badge>}
                {r.review?.status === 'corrected' && <Badge tone="amber">Doctor's diagnosis: {CLASS_META[r.review.reviewed_class]?.full}</Badge>}</div>
              <p className="text-sm text-ink2">The model suggests <b>{CLASS_META[r.predicted_class]?.full}</b> with {Math.round(r.confidence * 100)}% confidence.</p>
              <ul className="space-y-2">{scores.map(([c, v]) => <li key={c} className="grid grid-cols-[150px_1fr_48px] items-center gap-3 text-xs"><span className="text-ink2">{CLASS_META[c]?.name}</span><Progress value={v} color={CLASS_META[c]?.color} /><span className="text-right tabular-nums text-muted">{Math.round(v * 100)}%</span></li>)}</ul>
              {r.patient_ref && <p className="text-xs text-muted">Patient {r.patient_ref} · {r.patient_age ?? '?'} y · {r.patient_sex || '?'} · {r.lesion_site || 'site not set'}{r.notes ? ` · ${r.notes}` : ''}</p>}
              <p className="text-xs text-muted">Analysed {fmtDate(r.created_at)}{r.shared_by ? ` · shared by ${r.shared_by}` : ''} · link valid until {fmtDate(r.expires_at)}</p>
              <p className="rounded-2xl bg-amber-50 p-3 text-xs text-amber-800 dark:bg-amber-500/10 dark:text-amber-200">AI decision support, not a diagnosis. A qualified clinician must examine the lesion.</p>
            </div>
          </Card>
        )}
        {state === 'ok' && r?.purpose === 'consult' && r.history?.length > 0 && (
          <Card className="p-5">
            <p className="mb-3 flex items-center gap-2 font-bold text-ink"><History className="h-4 w-4 text-accent" /> Earlier photos of this spot</p>
            <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {r.history.map((h) => (
                <li key={h.created_at} className="overflow-hidden rounded-2xl ring-1 ring-line">
                  <img src={mediaUrl(h.image_url)} alt="" className="aspect-square w-full object-cover" loading="lazy" />
                  <div className="p-2 text-xs"><p className="font-semibold text-ink">{fmtDate(h.created_at)}</p><p className="text-muted">AI: {CLASS_META[h.predicted_class]?.name} {Math.round(h.confidence * 100)}%{h.change ? ` · ${h.change}` : ''}</p>
                    {h.reviewed_class && <p className="text-muted">Doctor: {CLASS_META[h.reviewed_class]?.name}</p>}</div>
                </li>
              ))}
            </ul>
          </Card>
        )}
        {state === 'ok' && r?.purpose === 'consult' && <OpinionForm token={token} password={usedPw} r={r} onSent={() => open(usedPw)} />}
      </div>
    </div>
  )
}

const URGENCY = [['routine', 'Routine'], ['soon', 'See soon (weeks)'], ['urgent', 'Urgent (days)']]

function OpinionForm({ token, password, r, onSent }) {
  const [f, setF] = useState({ name: r.specialist_name || '', diagnosis: '', diagnosis_text: '', urgency: 'routine', advice: '' })
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  if (r.opinion) {
    return (
      <Card className="p-5" data-testid="opinion-sent">
        <p className="flex items-center gap-2 font-bold text-ink"><CheckCircle2 className="h-5 w-5 text-brand-600" /> Your opinion was sent. Thank you.</p>
        <p className="mt-1 text-sm text-ink2">{r.opinion.name}: {r.opinion.diagnosis_label}{r.opinion.advice ? ` · ${r.opinion.advice}` : ''}</p>
      </Card>
    )
  }
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value })
  const send = async (e) => {
    e.preventDefault()
    setBusy(true); setErr('')
    try { await shareApi.opinion(token, { ...f, password, diagnosis_text: f.diagnosis_text || null, advice: f.advice || null }); onSent() }
    catch (e2) { setErr(errorMessage(e2)) } finally { setBusy(false) }
  }
  return (
    <Card className="p-5">
      <form onSubmit={send} className="space-y-3">
        <p className="flex items-center gap-2 font-bold text-ink"><Stethoscope className="h-5 w-5 text-accent" /> Your opinion</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <label><span className="label">Your name</span><input className="input" required minLength={2} maxLength={120} value={f.name} onChange={set('name')} /></label>
          <label><span className="label">Diagnosis</span>
            <select className="input" required value={f.diagnosis} onChange={set('diagnosis')}>
              <option value="">Choose…</option>
              {Object.entries(CLASS_META).map(([k, m]) => <option key={k} value={k}>{m.full}</option>)}
              <option value="other">Something else (write it below)</option>
            </select></label>
        </div>
        {f.diagnosis === 'other' && <label className="block"><span className="label">Which diagnosis</span><input className="input" required maxLength={200} value={f.diagnosis_text} onChange={set('diagnosis_text')} /></label>}
        <div><span className="label">How soon should the patient be seen?</span>
          <div className="flex flex-wrap gap-2">{URGENCY.map(([v, l]) => (
            <button type="button" key={v} onClick={() => setF({ ...f, urgency: v })} aria-pressed={f.urgency === v}
              className={`rounded-full px-4 py-2 text-sm font-semibold ring-1 ${f.urgency === v ? (v === 'urgent' ? 'bg-red-600 text-white ring-red-600' : 'bg-brand-600 text-white ring-brand-600') : 'text-ink2 ring-line hover:bg-subtle'}`}>{l}</button>
          ))}</div></div>
        <label className="block"><span className="label">Advice for the clinic</span><textarea className="input min-h-[100px]" maxLength={4000} placeholder="e.g. Excision biopsy with 2 mm margins; or re-photograph in 3 months" value={f.advice} onChange={set('advice')} /></label>
        {err && <p className="text-sm text-red-600">{err}</p>}
        <Button type="submit" disabled={busy || !f.diagnosis || f.name.trim().length < 2}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Send opinion</Button>
        <p className="text-xs text-muted">Your answer goes only to the clinic that asked. It can be sent once.</p>
      </form>
    </Card>
  )
}
