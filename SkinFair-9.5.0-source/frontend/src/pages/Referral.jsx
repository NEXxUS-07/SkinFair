import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, Printer } from 'lucide-react'
import { LogoMark } from '../components/Logo'
import { MarksOverlay } from '../components/Annotator'
import { useAuth } from '../context/AuthContext'
import useAsync from '../hooks/useAsync'
import { annotationApi, historyApi, mediaUrl, reviewApi } from '../utils/api'
import { CLASS_META, highRiskAlternatives, pct } from '../utils/classes'
import { parseTime } from '../utils/clock'

const URGENCY = {
  urgent: ['Urgent (suspected skin cancer pathway, within 2 weeks)', '#B91C1C'],
  soon: ['Soon (within 4–6 weeks)', '#B45309'],
  routine: ['Routine', '#047857'],
}
const day = (d) => new Date(d).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })

/** A field that is edited on screen and prints as plain text. */
function Field({ value, onChange, placeholder, multiline, className = '' }) {
  const cls = `no-print w-full rounded-md border border-dashed border-slate-300 bg-amber-50/40 px-2 py-1 text-slate-900 outline-none focus:border-brand-600 ${className}`
  return (
    <>
      {multiline
        ? <textarea className={cls} rows={3} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
        : <input className={cls} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />}
      <span className={`print-only whitespace-pre-wrap ${className}`}>{value || ' '}</span>
    </>
  )
}

/** Printable referral letter to a dermatologist: findings, photos and how the spot has changed over time. */
export default function Referral() {
  const { id } = useParams()
  const { user } = useAuth()
  const nav = useNavigate()
  const { data: r, error } = useAsync(() => historyApi.get(id), [id])
  const { data: marks } = useAsync(() => annotationApi.get(id).catch(() => ({ items: [] })), [id])
  const { data: rev } = useAsync(() => reviewApi.get(id).catch(() => null), [id])
  const { data: ver } = useAsync(() => reviewApi.verification(id).catch(() => null), [id])
  const { data: tl } = useAsync(() => (r?.patient_ref ? historyApi.timeline(r.patient_ref).catch(() => null) : Promise.resolve(null)), [r?.patient_ref])
  const [f, setF] = useState(null)

  useEffect(() => {
    if (!r || f) return
    const meta = CLASS_META[r.predicted_class]
    const worry = highRiskAlternatives(r).map(([c, p]) => `${CLASS_META[c].full} (${pct(p)})`)
    setF({
      to: '', clinic: '',
      urgency: r.risk_level === 'high' || worry.length ? 'urgent' : r.risk_level === 'medium' || r.uncertainty?.status === 'uncertain' || r.change_check?.verdict === 'changed' ? 'soon' : 'routine',
      reason: `Please assess a skin lesion${r.lesion_site ? ` on the ${r.lesion_site}` : ''}. AI-assisted analysis suggests ${meta.full} `
        + `(${pct(r.confidence)} model confidence)${worry.length ? `; ${worry.join(', ')} cannot be ruled out` : ''}.`
        + (r.change_check?.verdict === 'changed' ? ` Compared with the previous photo it has changed: ${r.change_check.findings.join('; ')}.` : ''),
      history: r.notes || '',
      from: user?.full_name || '', contact: user?.email || '',
    })
  }, [r]) // eslint-disable-line react-hooks/exhaustive-deps

  // earlier photos of the same spot (same patient and body site), oldest first, up to this one
  const history = useMemo(() => {
    if (!tl || !r) return []
    const g = tl.groups?.find((x) => x.site === (r.lesion_site || 'unspecified'))
    if (!g) return []
    const until = g.items.findIndex((x) => x.id === r.id)
    return (until >= 0 ? g.items.slice(0, until + 1) : g.items).slice(-6)
  }, [tl, r])

  if (error) return <div className="flex min-h-screen items-center justify-center bg-slate-100 text-red-600">{error}</div>
  if (!r || !f) return <div className="flex min-h-screen items-center justify-center bg-slate-100 text-slate-500">Preparing the letter…</div>
  const meta = CLASS_META[r.predicted_class]
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v }))

  return (
    <div className="min-h-screen bg-slate-100 py-8 text-slate-800 print:bg-white print:py-0" style={{ colorScheme: 'light' }}>
      <style>{'.print-only{display:none}@media print{.print-only{display:block}@page{margin:12mm}}'}</style>
      <div className="no-print mx-auto mb-4 flex max-w-[210mm] flex-wrap items-center justify-between gap-2 px-4">
        <button onClick={() => (window.history.state?.idx > 0 ? nav(-1) : nav(`/report/${id}`))} className="inline-flex items-center gap-2 text-sm font-medium text-slate-600 hover:text-slate-900"><ArrowLeft className="h-4 w-4" /> Back</button>
        <p className="text-xs text-slate-500">Fill in the yellow fields, then print or save as PDF.</p>
        <button onClick={() => window.print()} className="inline-flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white shadow hover:bg-brand-700"><Printer className="h-4 w-4" /> Print / Save as PDF</button>
      </div>

      <article className="mx-auto max-w-[210mm] bg-white p-10 text-[13px] leading-relaxed print:text-[12px] print:leading-normal shadow-xl print:max-w-none print:p-0 print:shadow-none">
        <header className="flex items-start justify-between border-b-2 border-brand-600 pb-4">
          <div className="flex items-center gap-3">
            <LogoMark className="h-10 w-10" />
            <div><p className="text-lg font-bold text-slate-900">Referral to dermatology</p><p className="text-xs text-slate-500">Prepared with SkinFair</p></div>
          </div>
          <div className="text-right text-xs text-slate-500"><p>{day(new Date())}</p>{ver?.code && <p className="font-mono text-slate-700">Report code {ver.code}</p>}</div>
        </header>

        <section className="mt-5 grid grid-cols-2 gap-6">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">To</p>
            <Field value={f.to} onChange={set('to')} placeholder="Dr … , Consultant Dermatologist" className="font-semibold" />
            <Field value={f.clinic} onChange={set('clinic')} placeholder="Clinic / hospital, address" />
          </div>
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Patient</p>
            <p className="font-semibold text-slate-900">{r.patient_ref || r.user_name || '—'}</p>
            <p className="text-slate-600">{[r.patient_age && `${r.patient_age} years`, r.patient_sex, r.lesion_site && `spot on the ${r.lesion_site}`].filter(Boolean).join(' · ') || '—'}</p>
          </div>
        </section>

        <section className="mt-5 rounded-lg border-l-4 p-3" style={{ borderColor: URGENCY[f.urgency][1], background: '#F8FAFC' }}>
          <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Urgency</p>
          <select className="no-print mt-1 rounded-md border border-dashed border-slate-300 bg-amber-50/40 px-2 py-1 font-semibold" value={f.urgency} onChange={(e) => set('urgency')(e.target.value)}>
            {Object.entries(URGENCY).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}
          </select>
          <p className="print-only font-semibold" style={{ color: URGENCY[f.urgency][1] }}>{URGENCY[f.urgency][0]}</p>
        </section>

        <section className="mt-5">
          <p>Dear {f.to ? f.to.split(',')[0] : 'colleague'},</p>
          <div className="mt-2"><Field value={f.reason} onChange={set('reason')} multiline /></div>
          <p className="mt-3 text-[11px] font-semibold uppercase tracking-wide text-slate-500">History and examination</p>
          <Field value={f.history} onChange={set('history')} multiline placeholder="How long it has been there, symptoms (itch, bleeding), personal or family history of skin cancer, sun exposure, medicines…" />
        </section>

        <section className="mt-5 grid grid-cols-[1fr_auto] gap-6" style={{ breakInside: 'avoid' }}>
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">AI-assisted findings</p>
            <table className="mt-1 w-full">
              <tbody>
                <tr><td className="py-0.5 pr-3 text-slate-500">Most likely</td><td className="font-semibold">{meta.full} · {pct(r.confidence)} · {r.risk_level} risk</td></tr>
                <tr><td className="py-0.5 pr-3 align-top text-slate-500">Also considered</td><td>{Object.entries(r.all_class_scores).sort((a, b) => b[1] - a[1]).slice(1, 4).map(([c, p]) => `${CLASS_META[c].full} ${pct(p)}`).join(' · ')}</td></tr>
                {r.uncertainty?.status === 'uncertain' && <tr><td className="py-0.5 pr-3 align-top text-slate-500">Reliability</td><td className="text-amber-700">The model was unsure: {(r.uncertainty.reasons || []).map((x) => x.message).join(' ') || 'interpret with care.'}</td></tr>}
                {rev && rev.status !== 'pending' && <tr><td className="py-0.5 pr-3 text-slate-500">Clinician review</td><td>{rev.reviewer}: {rev.status}{rev.reviewed_class ? ` (${CLASS_META[rev.reviewed_class]?.full || rev.reviewed_class})` : ''}{rev.note ? ` · ${rev.note}` : ''}</td></tr>}
              </tbody>
            </table>
          </div>
          <figure className="w-40">
            <div className="relative"><img src={mediaUrl(r.image_url)} alt="The spot" className="aspect-square w-full rounded-lg object-cover" /><MarksOverlay items={marks?.items} /></div>
            <figcaption className="mt-1 text-center text-[11px] text-slate-500">{day(r.created_at)}{marks?.items?.length ? " · with the doctor's marks" : ''}</figcaption>
          </figure>
        </section>

        {history.length > 1 && (
          <section className="mt-6" style={{ breakInside: 'avoid' }}>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Change history of this spot</p>
            <div className="mt-2 grid grid-cols-7 gap-2">
              {history.map((h) => (
                <figure key={h.id}>
                  <img src={mediaUrl(h.image_url)} alt={`Photo from ${day(h.created_at)}`} className={`aspect-square w-full rounded-md object-cover ${h.id === r.id ? 'ring-2 ring-brand-600' : ''}`} />
                  <figcaption className="mt-0.5 text-center text-[10px] leading-tight text-slate-500">{parseTime(h.created_at).toLocaleDateString()}<br />{CLASS_META[h.predicted_class].name} {pct(h.confidence)}</figcaption>
                </figure>
              ))}
            </div>
            <ul className="mt-2 list-disc pl-5 text-[12.5px] text-slate-700">
              {history.filter((h) => h.change_check?.findings?.length || h.change_check?.verdict === 'stable').map((h) => (
                <li key={h.id}>{day(h.created_at)}: {h.change_check.verdict === 'changed' ? h.change_check.findings.join('; ') : 'no measurable change from the photo before'}</li>
              ))}
              {(tl?.groups?.find((x) => x.site === (r.lesion_site || 'unspecified'))?.alerts || []).map((a) => <li key={a}>{a}</li>)}
            </ul>
          </section>
        )}

        <section className="mt-4 grid grid-cols-2 gap-6" style={{ breakInside: 'avoid' }}>
          <div>
            <p>Yours sincerely,</p>
            <div className="mt-6 h-px bg-slate-400" />
            <Field value={f.from} onChange={set('from')} placeholder="Your name" className="font-semibold" />
            <Field value={f.contact} onChange={set('contact')} placeholder="Phone / e-mail" />
          </div>
          <div className="self-end space-y-2 text-[10.5px] leading-snug text-slate-500">
            {ver?.code && <p className="rounded-lg border border-slate-200 p-2.5">The full report can be checked at <span className="font-mono">/verify</span> in SkinFair with code <b className="font-mono text-slate-800">{ver.code}</b>.</p>}
            <p className="text-slate-400">The AI findings are decision support from a model trained on dermoscopic images (HAM10000). They are not a
              diagnosis and must be interpreted with history, examination and, where indicated, histopathology.</p>
          </div>
        </section>
      </article>
    </div>
  )
}
