import ResearchComparison from '../components/ResearchComparison'
import TreatmentButton from '../components/TreatmentPanel'
import { useEffect, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { ArrowLeft, Braces, Download, FileText, Hospital, Loader2, Printer } from 'lucide-react'
import { saveFile } from '../utils/download'
import ShareActions from '../components/ShareActions'
import { LogoMark } from '../components/Logo'
import { useAuth } from '../context/AuthContext'
import useAsync from '../hooks/useAsync'
import api, { annotationApi, download, historyApi, mediaUrl, reviewApi, shareApi } from '../utils/api'
import { MarksOverlay } from '../components/Annotator'
import { CLASS_META, CLASSES, fmtDate, highRiskAlternatives, pct, pctRange } from '../utils/classes'
import UncertaintyBanner from '../components/UncertaintyBanner'
import { ADVICE } from './Predict'
import CaseChat from '../components/CaseChat'
import CheckupPanel from '../components/CheckupPanel'
import LiveBridge from '../components/LiveBridge'

const RISK_COLOR = { high: '#B91C1C', medium: '#B45309', low: '#047857' }

/** Printable clinical report — always rendered light (it's a document). */
// one size and style for every toolbar button
const TB = 'inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-lg bg-white px-3 text-sm font-medium text-slate-700 shadow-sm ring-1 ring-inset ring-slate-200 transition hover:bg-slate-50 disabled:opacity-60'

export default function Report() {
  const { id } = useParams()
  const { user } = useAuth()
  const nav = useNavigate()
  const [params] = useSearchParams()
  const { data: r, loading, error } = useAsync(() => historyApi.get(id), [id])
  const { data: ver } = useAsync(() => reviewApi.verification(id).catch(() => null), [id])
  const { data: rev } = useAsync(() => reviewApi.get(id).catch(() => null), [id])
  const { data: hospital } = useAsync(() => api.get('/hospital-link/status').then((x) => x.data).catch(() => null), [])
  const [sendBusy, setSendBusy] = useState(false)
  const [sendMsg, setSendMsg] = useState(null)
  const sendHospital = async () => {
    setSendBusy(true); setSendMsg(null)
    try { const x = (await api.post(`/history/${id}/send-to-hospital`)).data; setSendMsg({ ok: x.ok, text: x.ok ? `Sent (${x.detail})` : `Not sent: ${x.detail}` }) }
    catch (e) { setSendMsg({ ok: false, text: e?.response?.data?.detail || 'Not sent' }) } finally { setSendBusy(false) }
  }
  const { data: consults } = useAsync(() => shareApi.list(id).then((l) => l.filter((x) => x.opinion)).catch(() => []), [id])
  const { data: marks } = useAsync(() => annotationApi.get(id).catch(() => ({ items: [] })), [id])
  const [qr, setQr] = useState('')
  const [pdfBusy, setPdfBusy] = useState(false)
  const [pdfMsg, setPdfMsg] = useState('')
  const downloadPdf = async () => {
    setPdfBusy(true); setPdfMsg('')
    try {
      const blob = await reviewApi.reportPdf(id)
      const name = `SkinFair-report-${new Date(r.created_at).toISOString().slice(0, 10).replace(/-/g, '')}-${r.id.slice(0, 6).toUpperCase()}.pdf`
      const where = await saveFile(blob, name)
      setPdfMsg(`Saved: ${where}`)
    } catch { setPdfMsg('Could not create the PDF. Please try again.') } finally { setPdfBusy(false) }
  }
  useEffect(() => {
    if (!ver?.path) return
    import('qrcode').then((Q) => Q.toDataURL(`${window.location.origin}${ver.path}`, { width: 220, margin: 1 })).then(setQr).catch(() => setQr(''))
  }, [ver?.path])

  if (loading) return <div className="flex min-h-screen items-center justify-center bg-slate-100 text-slate-500">Loading report…</div>
  if (error) return <div className="flex min-h-screen items-center justify-center bg-slate-100 text-red-600">{error}</div>
  if (user?.role === 'super_admin' && params.get('compare') === '1' && r?.id === id) return <ResearchComparison key={id} record={r} />
  const meta = CLASS_META[r.predicted_class]
  const advice = ADVICE[r.risk_level]
  const sorted = [...CLASSES].sort((a, b) => r.all_class_scores[b] - r.all_class_scores[a])
  const reportNo = `SF-${new Date(r.created_at).toISOString().slice(0, 10).replace(/-/g, '')}-${r.id.slice(0, 6).toUpperCase()}`

  return (
    <div className="min-h-screen bg-slate-100 pb-8 text-slate-800 print:bg-white print:py-0" style={{ colorScheme: 'light' }}>
      <div className="no-print sticky top-0 z-20 mb-4 border-b border-slate-200 bg-slate-100/95 px-4 py-3 backdrop-blur">
        <div className="mx-auto flex max-w-[210mm] flex-col gap-2.5">
          <div className="flex items-center justify-between gap-3">
            <button onClick={() => (window.history.state?.idx > 0 ? nav(-1) : nav('/history'))} className={TB}><ArrowLeft className="h-4 w-4" /> Back</button>
            <div className="flex items-center gap-2">
              {pdfMsg && <span role="status" className="hidden text-xs text-slate-500 sm:inline">{pdfMsg}</span>}
              <button onClick={() => window.print()} className={TB}><Printer className="h-4 w-4" /> Print</button>
              <button onClick={downloadPdf} disabled={pdfBusy} className={`${TB} !bg-brand-600 !text-white !ring-brand-600 hover:!bg-brand-700`}>
                {pdfBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />} Download PDF (A4)</button>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <ShareActions r={r} btnClass={TB} />
            <span className="mx-1 hidden h-6 w-px bg-slate-300 sm:block" aria-hidden="true" />
            <button onClick={async () => { try { download((await api.get(`/history/${r.id}/fhir`, { responseType: 'blob' })).data, `skinfair-${r.id.slice(0, 8)}.fhir.json`) } catch { /* not allowed */ } }}
              title="Export for hospital systems (FHIR R4, SNOMED CT codes)" className={TB}><Braces className="h-4 w-4" /> FHIR</button>
            <button onClick={async () => { try { download((await api.get(`/history/${r.id}/hl7`, { responseType: 'blob' })).data, `skinfair-${r.id.slice(0, 8)}.hl7`) } catch { /* not allowed */ } }}
              title="HL7 v2.5.1 result message (ORU^R01, SNOMED CT codes)" className={TB}><Braces className="h-4 w-4" /> HL7</button>
            {hospital?.connected && (
              <button onClick={sendHospital} disabled={sendBusy} title="Send this result to the hospital record system" className={TB}>
                {sendBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Hospital className="h-4 w-4" />} Send to hospital</button>
            )}
            <button onClick={() => nav(`/referral/${r.id}`)} className={TB}><FileText className="h-4 w-4" /> Referral letter</button>
            {sendMsg && <span role="status" className={`text-xs ${sendMsg.ok ? 'text-emerald-700' : 'text-red-600'}`}>{sendMsg.text}</span>}
          </div>
        </div>
      </div>

      <article className="mx-auto max-w-[210mm] bg-white p-10 shadow-xl print:max-w-none print:p-0 print:shadow-none">
        <header className="flex items-start justify-between border-b-2 border-brand-600 pb-5">
          <div className="flex items-center gap-3">
            <LogoMark className="h-11 w-11" />
            <div><p className="text-lg font-bold text-slate-900">SkinFair</p><p className="text-xs text-slate-500">AI-assisted dermoscopy analysis report</p></div>
          </div>
          <div className="text-right text-xs text-slate-500">
            <p className="font-mono text-sm font-semibold text-slate-800">{reportNo}</p>
            <p>Analysed {fmtDate(r.created_at)}</p>
            <p>Printed {fmtDate(new Date().toISOString())}</p>
          </div>
        </header>

        <section className="mt-6 grid grid-cols-5 gap-4 rounded-lg bg-slate-50 p-4 text-sm">
          {[['Patient ID', r.patient_ref || '—'], ['Age', r.patient_age ? `${r.patient_age} years` : '—'], ['Sex', r.patient_sex || '—'], ['Body site', r.lesion_site || '—'], ['Skin type', r.skin_type ? `${['I', 'II', 'III', 'IV', 'V', 'VI'][r.skin_type - 1]}${r.skin_type_source === 'estimated' ? ' (est.)' : ''}` : '—']].map(([l, v]) => (
            <div key={l}><p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{l}</p><p className="mt-0.5 font-medium capitalize text-slate-900">{v}</p></div>
          ))}
        </section>

        <section className="mt-6 grid grid-cols-[1fr_auto] items-start gap-6">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">AI finding</p>
            <h1 className="mt-1 text-2xl font-bold text-slate-900">{meta.full}</h1>
            <p className="mt-1 text-sm text-slate-600">{r.description}</p>
            <div className="mt-3 flex items-center gap-3 text-sm">
              <span className="rounded-full px-3 py-1 text-xs font-bold uppercase tracking-wide text-white" style={{ background: RISK_COLOR[r.risk_level] }}>{r.risk_level} risk</span>
              <span>Confidence <b>{pct(r.confidence)}</b>{r.confidence_range && <> (range <b>{pctRange(r.confidence, r.confidence_range)}</b>)</>}</span>
              {r.low_confidence && <span className="text-amber-700">· low confidence</span>}
            </div>
          </div>
          <div className="w-44 rounded-lg border p-3 text-center" style={{ borderColor: meta.color }}>
            <p className="text-3xl font-bold" style={{ color: meta.color }}>{pct(r.confidence)}</p>
            <p className="text-[11px] uppercase tracking-wide text-slate-500">model confidence</p>
          </div>
        </section>

        <div className="no-print mt-3 flex justify-start"><TreatmentButton condition={r.predicted_class} label="Treatment & medicines" /></div>
        <div className="no-print mt-2 flex items-center justify-end gap-2 text-xs text-slate-500">
          <label htmlFor="skin-type">Correct the skin type:</label>
          <select id="skin-type" defaultValue={r.skin_type || ''} className="rounded-md border border-slate-300 bg-white px-2 py-1 text-slate-800"
            onChange={async (e) => { try { await reviewApi.setSkinType(r.id, e.target.value ? Number(e.target.value) : null); window.location.reload() } catch { /* not allowed */ } }}>
            <option value="">unknown</option>
            {['I', 'II', 'III', 'IV', 'V', 'VI'].map((l, i) => <option key={l} value={i + 1}>Type {l}</option>)}
          </select>
        </div>
        <UncertaintyBanner u={r.uncertainty} print />
        {highRiskAlternatives(r).length > 0 && (
          <section className="mt-5 rounded-lg border-l-4 border-red-700 bg-red-50 p-4 text-sm">
            <p className="font-semibold text-red-900">Safety net: {highRiskAlternatives(r).map(([c, p]) => `${CLASS_META[c].full} (${pct(p)})`).join(', ')} cannot be ruled out.</p>
            <p className="mt-1 text-red-800">A high-risk class received a significant probability. Dermatologist review is recommended regardless of the top prediction.</p>
          </section>
        )}
        <section className="mt-5 rounded-lg border-l-4 p-4 text-sm" style={{ borderColor: RISK_COLOR[r.risk_level], background: '#F8FAFC' }}>
          <p className="font-semibold text-slate-900">Suggested next step: {advice.title}</p>
          <p className="mt-1 text-slate-600">{advice.text}</p>
          {r.risk_level !== 'low' && <a href={`/care?specialty=dermatology&reason=${encodeURIComponent(`AI finding: ${meta.full}`)}`} className="no-print mt-2 inline-block font-semibold text-brand-600 underline">Find a dermatologist near you →</a>}
        </section>

        <section className="mt-6 grid grid-cols-2 gap-4" style={{ breakInside: 'avoid' }}>
          <figure><div className="relative"><img src={mediaUrl(r.image_url)} alt="lesion" className="aspect-square w-full rounded-lg object-cover" /><MarksOverlay items={marks?.items} /></div><figcaption className="mt-1 text-center text-xs text-slate-500">{marks?.items?.length ? "Image with the doctor's marks" : 'Dermoscopic image'}</figcaption></figure>
          <figure>{r.gradcam_image_url ? <img src={mediaUrl(r.gradcam_image_url)} alt="Grad-CAM" className="aspect-square w-full rounded-lg object-cover" /> : <div className="flex aspect-square items-center justify-center rounded-lg bg-slate-100 text-xs text-slate-400">Not computed</div>}<figcaption className="mt-1 text-center text-xs text-slate-500">Grad-CAM attention map</figcaption></figure>
        </section>

        <section className="mt-6" style={{ breakInside: 'avoid' }}>
          <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500">Class probabilities</p>
          <table className="w-full text-sm">
            <tbody>
              {sorted.map((c) => (
                <tr key={c} className="border-b border-slate-100">
                  <td className="py-1.5 pr-3"><span className="mr-2 inline-block h-2 w-2 rounded-full" style={{ background: CLASS_META[c].color }} />{CLASS_META[c].full}</td>
                  <td className="w-1/2 py-1.5"><div className="h-2 rounded-full bg-slate-100"><div className="h-2 rounded-full" style={{ width: `${r.all_class_scores[c] * 100}%`, background: CLASS_META[c].color }} /></div></td>
                  <td className="w-20 py-1.5 text-right font-medium tabular-nums">{pct(r.all_class_scores[c])}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        {r.shap_image_url && (
          <section className="mt-6" style={{ breakInside: 'avoid' }}>
            <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500">SHAP explanation (top-3 classes)</p>
            <img src={mediaUrl(r.shap_image_url)} alt="SHAP" className="w-full rounded-lg border border-slate-100" />
          </section>
        )}

        {consults?.map((c) => (
          <section key={c.id} className="mt-6 rounded-lg border-l-4 border-brand-600 bg-slate-50 p-4 text-sm" style={{ breakInside: 'avoid' }}>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Specialist opinion · {new Date(c.answered_at).toLocaleDateString()}{c.opinion.urgency !== 'routine' ? ` · ${c.opinion.urgency === 'urgent' ? 'URGENT' : 'see soon'}` : ''}</p>
            <p className="mt-1 font-semibold text-slate-800">{c.opinion.name}: {c.opinion.diagnosis_label}{c.opinion.diagnosis_text ? ` (${c.opinion.diagnosis_text})` : ''}</p>
            {c.opinion.advice && <p className="mt-1 whitespace-pre-wrap text-slate-700">{c.opinion.advice}</p>}
          </section>
        ))}
        {r.notes && <section className="mt-6 text-sm"><p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">Clinical notes</p><p className="whitespace-pre-wrap rounded-lg bg-slate-50 p-3">{r.notes}</p></section>}

        <section className="mt-10 grid grid-cols-[1fr_1fr_auto] items-end gap-8 text-sm" style={{ breakInside: 'avoid' }}>
          <div><div className="h-10 border-b border-slate-400" /><p className="mt-1 text-xs text-slate-500">Requested by: {r.user_name || user?.full_name}</p></div>
          <div>
            {rev?.reviewer && rev.status !== 'pending'
              ? <p className="border-b border-slate-400 pb-1 text-sm font-semibold text-slate-700">{rev.reviewer} · {rev.status}{rev.reviewed_at ? ` · ${new Date(rev.reviewed_at).toLocaleDateString()}` : ''}</p>
              : <div className="h-10 border-b border-slate-400" />}
            <p className="mt-1 text-xs text-slate-500">Reviewing clinician signature &amp; date</p>
          </div>
          {ver && (
            <div className="flex items-center gap-3 rounded-lg border border-slate-200 p-2">
              {qr && <img src={qr} alt="QR code to verify this report" className="h-24 w-24" />}
              <div className="text-[10px] leading-snug text-slate-500"><p className="font-bold uppercase tracking-wide text-slate-700">Verify this report</p>
                <p className="mt-1">Scan the code, or open<br /><span className="font-mono">/verify</span> in SkinFair</p>
                <p className="mt-1 font-mono text-[11px] font-bold tracking-wider text-slate-800">{ver.code}</p></div>
            </div>
          )}
        </section>

        <footer className="mt-8 border-t border-slate-200 pt-3 text-[10px] leading-relaxed text-slate-400">
          Generated by SkinFair ({r.model_version || 'EfficientNet'}; trained on HAM10000, fairness-balanced with diffusion-generated data).
          This is an AI decision-support result. It is not a diagnosis and must be interpreted by a qualified clinician
          together with history, examination and, where indicated, histopathology. Prediction ID {r.id}.
        </footer>
      </article>
      <div className="px-4 print:hidden">
        <LiveBridge />
        <CheckupPanel r={r} user={user} />
        <CaseChat pid={r.id} autoFocus={params.get('chat') === '1'} />
      </div>
    </div>
  )
}
