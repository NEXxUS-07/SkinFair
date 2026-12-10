import { useEffect, useState } from 'react'
import { AlertTriangle, BookOpen, CheckCircle2, ChevronDown, ExternalLink, HeartPulse, Loader2, Pill, ShieldCheck, Stethoscope } from 'lucide-react'
import { Button, Modal } from './ui'
import { conditionsApi, errorMessage, mediaUrl } from '../utils/api'

// what a medicine looks like, from its name and use: drawn pictures of the form (not brand products)
function formOf(m) {
  const t = `${m.name} ${m.use}`.toLowerCase()
  if (/spf|sunscreen/.test(t)) return 'sun'
  if (/capsule/.test(t)) return 'capsule'
  if (/injection|mab\b|mab |biologic|immunotherapy|intralesional|rituximab|dupilumab|omalizumab/.test(t)) return 'injection'
  if (/tablet|capsule|oral|prednisolone|doxycycline|lymecycline|methotrexate|hydroxychloroquine|isotretinoin|finasteride|baricitinib|ivermectin tablets|antihistamine|cetirizine|loratadine|fexofenadine|paracetamol|ibuprofen|aciclovir \/ valaciclovir|flucloxacillin|cefalexin|itraconazole|propranolol|vismodegib|dabrafenib/.test(t)) return 'tablet'
  if (/shampoo|solution|foam|spray|lacquer|wash|cleanser|paint|lotion/.test(t)) return 'bottle'
  return 'tube'
}

const FORM_LABEL = { tube: 'Cream / gel / ointment', tablet: 'Tablets', capsule: 'Capsules', bottle: 'Liquid / lotion / spray', injection: 'Injection (clinic)', sun: 'Sunscreen' }

// a real photo of this form of medicine (openly licensed, fetched by the clinic server), else the drawing
let photosOnce = null
const loadPhotos = () => (photosOnce ||= conditionsApi.medicinePhotos().catch(() => { photosOnce = null; return {} }))

function MedPhoto({ form, photos }) {
  const p = photos?.[form] || (form === 'capsule' ? photos?.tablet : null)
  const [src, setSrc] = useState(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => { setSrc(p ? mediaUrl(p.url) : null); setFailed(false) }, [p])
  if (!p || failed) return <span className="flex h-16 w-16 flex-none items-center justify-center rounded-xl bg-subtle"><FormPicture form={form} /></span>
  return (
    <img src={src} alt={FORM_LABEL[form]} title={`${FORM_LABEL[form]} · photo: ${p.credit}, ${p.license} (${p.source})`} loading="lazy" referrerPolicy="no-referrer"
      onError={() => (p.direct && src !== p.direct ? setSrc(p.direct) : setFailed(true))}
      className="h-16 w-16 flex-none rounded-xl bg-subtle object-cover ring-1 ring-line" data-testid="medicine-photo" />
  )
}

function FormPicture({ form }) {
  const common = { viewBox: '0 0 64 64', className: 'h-11 w-11 flex-none', 'aria-hidden': true }
  if (form === 'tablet' || form === 'capsule') return (
    <svg {...common}><rect x="6" y="14" width="52" height="36" rx="8" fill="#E6F4EC" stroke="#157F46" strokeWidth="2" />
      {[18, 32, 46].map((x) => [24, 40].map((y) => <circle key={`${x}${y}`} cx={x} cy={y} r="5" fill="#fff" stroke="#22C55E" strokeWidth="2" />))}</svg>)
  if (form === 'bottle') return (
    <svg {...common}><rect x="24" y="6" width="16" height="9" rx="2" fill="#157F46" /><path d="M20 16h24l4 8v32a4 4 0 0 1-4 4H20a4 4 0 0 1-4-4V24z" fill="#E6F4EC" stroke="#157F46" strokeWidth="2" />
      <rect x="20" y="30" width="24" height="14" rx="2" fill="#fff" stroke="#22C55E" strokeWidth="1.5" /><path d="M28 37h8M32 33v8" stroke="#22C55E" strokeWidth="2.5" strokeLinecap="round" /></svg>)
  if (form === 'injection') return (
    <svg {...common}><path d="M44 8l12 12M50 14l-8 8M14 50l-8 8" stroke="#157F46" strokeWidth="3" strokeLinecap="round" />
      <rect x="18" y="20" width="16" height="34" rx="3" transform="rotate(45 26 37)" fill="#E6F4EC" stroke="#157F46" strokeWidth="2" /></svg>)
  if (form === 'sun') return (
    <svg {...common}><circle cx="32" cy="32" r="11" fill="#FDE68A" stroke="#F59E0B" strokeWidth="2" />
      {[0, 45, 90, 135, 180, 225, 270, 315].map((a) => <line key={a} x1="32" y1="8" x2="32" y2="15" stroke="#F59E0B" strokeWidth="3" strokeLinecap="round" transform={`rotate(${a} 32 32)`} />)}</svg>)
  return (
    <svg {...common}><path d="M10 22h34l10 6v8l-10 6H10z" fill="#E6F4EC" stroke="#157F46" strokeWidth="2" strokeLinejoin="round" />
      <rect x="54" y="27" width="6" height="10" rx="1.5" fill="#157F46" /><path d="M10 22v20" stroke="#157F46" strokeWidth="4" />
      <path d="M24 32h10M29 27v10" stroke="#22C55E" strokeWidth="2.5" strokeLinecap="round" /></svg>)
}

const List = ({ icon: Icon, title, items, tone = 'text-accent', open = false }) => (!items?.length ? null : (
  <details open={open} className="group rounded-2xl bg-subtle px-4 py-3">
    <summary className="flex cursor-pointer list-none items-center gap-2 text-[13px] font-bold text-ink"><Icon className={`h-4 w-4 ${tone}`} /> {title}
      <span className="ml-auto text-[11px] font-semibold text-muted">{items.length}</span><ChevronDown className="h-4 w-4 text-muted transition group-open:rotate-180" /></summary>
    <ul className="mt-2 space-y-1">{items.map((x) => <li key={x} className="flex gap-2 text-sm text-ink2"><span className="mt-2 h-1.5 w-1.5 flex-none rounded-full bg-accent" />{x}</li>)}</ul>
  </details>
))

/** "Treatment" button and panel for a result: what helps, medicines (with the form they come in), when to see a
 *  doctor. Content from the app's condition library (sources: DermNet, NHS, AAD). Information, not a prescription. */
export default function TreatmentButton({ condition, label = 'Treatment', className = '' }) {
  const [open, setOpen] = useState(false)
  const [c, setC] = useState(null)
  const [err, setErr] = useState('')
  const [photos, setPhotos] = useState(null)
  const show = () => {
    setOpen(true)
    if (!photos) loadPhotos().then(setPhotos)
    if (!c) conditionsApi.get(condition).then(setC).catch((e) => setErr(errorMessage(e)))
  }
  return (
    <>
      <Button onClick={show} className={className} data-testid="treatment-button"><Pill className="h-4 w-4" /> {label}</Button>
      <Modal open={open} onClose={() => setOpen(false)} title={c ? `Treatment · ${c.name}` : 'Treatment'} wide>
        {err && <p className="text-sm text-red-600">{err}</p>}
        {!c && !err && <p className="flex items-center gap-2 text-sm text-muted"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>}
        {c && (
          <div className="space-y-4" data-testid="treatment-panel">
            <p className="text-sm leading-relaxed text-ink2">{c.overview}</p>
            {c.urgency === 'high' && (
              <p className="flex gap-2 rounded-2xl bg-red-50 p-3 text-sm font-semibold text-red-800 ring-1 ring-red-200 dark:bg-red-500/10 dark:text-red-200 dark:ring-red-500/20">
                <AlertTriangle className="h-4 w-4 flex-none translate-y-0.5" /> This needs a doctor: treatment is decided after an examination (often a biopsy). The options below are what specialists use.</p>
            )}
            {!!c.medications?.length && (
              <section>
                <h4 className="flex items-center gap-2 text-[13px] font-bold text-ink"><Pill className="h-4 w-4 text-accent" /> Medicines <span className="text-[11px] font-semibold text-muted">pictures show the form, not a brand</span></h4>
                <div className="mt-2 grid gap-2 sm:grid-cols-2">{c.medications.map((m) => {
                  const form = formOf(m)
                  const otc = /otc/i.test(m.kind)
                  return (
                    <div key={m.name} className="flex gap-3 rounded-2xl p-2.5 ring-1 ring-line" data-testid="medicine">
                      <MedPhoto form={form} photos={photos} />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-bold text-ink" title={m.name}>{m.name}</p>
                        <p className="mt-0.5 flex flex-wrap items-center gap-1.5">
                          <span className={`rounded-full px-1.5 py-px text-[10px] font-bold ${otc ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-200' : 'bg-sky-100 text-sky-800 dark:bg-sky-500/15 dark:text-sky-200'}`}>{otc ? 'Over the counter' : 'Prescription'}</span>
                          <span className="text-[10px] font-semibold text-muted">{FORM_LABEL[form]}</span></p>
                        <p className="mt-1 line-clamp-2 text-xs text-ink2" title={m.use}>{m.use}</p>
                        {m.notes && <p className="mt-1 flex gap-1 text-[11px] font-semibold text-amber-700 dark:text-amber-300"><AlertTriangle className="h-3 w-3 flex-none translate-y-0.5" /><span className="line-clamp-2">{m.notes}</span></p>}
                      </div>
                    </div>
                  )
                })}</div>
              </section>
            )}
            <List icon={HeartPulse} title="What helps first" items={c.self_care} open />
            {!!c.treatments?.length && (
              <details className="group rounded-2xl bg-subtle px-4 py-3">
                <summary className="flex cursor-pointer list-none items-center gap-2 text-[13px] font-bold text-ink"><Stethoscope className="h-4 w-4 text-accent" /> Treatment options
                  <span className="ml-auto text-[11px] font-semibold text-muted">{c.treatments.length}</span><ChevronDown className="h-4 w-4 text-muted transition group-open:rotate-180" /></summary>
                <div className="mt-2 grid gap-2 sm:grid-cols-2">{c.treatments.map((t) => (
                  <div key={t.name} className="rounded-xl bg-surface p-3">
                    <p className="flex items-center justify-between gap-2 font-semibold text-ink">{t.name}<span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${/otc/i.test(t.kind) ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-200' : 'bg-sky-100 text-sky-800 dark:bg-sky-500/15 dark:text-sky-200'}`}>{/otc/i.test(t.kind) ? 'Over the counter' : t.kind}</span></p>
                    <p className="mt-1 text-sm text-ink2">{t.details}</p>
                  </div>
                ))}</div>
              </details>
            )}
            <List icon={AlertTriangle} title="See a doctor if" items={c.see_doctor} tone="text-red-600" open />
            <List icon={ShieldCheck} title="Prevention" items={c.prevention} />
            {!!c.references?.length && (
              <section className="flex flex-wrap items-center gap-2 text-sm">
                <BookOpen className="h-4 w-4 text-muted" /> <span className="text-muted">Sources:</span>
                {c.references.map((r) => <a key={r.url} href={r.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-semibold text-accent hover:underline">{r.label} <ExternalLink className="h-3 w-3" /></a>)}
              </section>
            )}
            <p className="flex gap-2 rounded-2xl bg-amber-50 p-3 text-[11px] text-amber-900 dark:bg-amber-500/10 dark:text-amber-100">
              <CheckCircle2 className="h-4 w-4 flex-none" /> General information, not a prescription. Ask a pharmacist or doctor before using a medicine, especially for children, in pregnancy or breastfeeding, with other illnesses or medicines, or if you have allergies. Follow the leaflet. If it gets worse or does not improve, see a doctor.</p>
          </div>
        )}
      </Modal>
    </>
  )
}
