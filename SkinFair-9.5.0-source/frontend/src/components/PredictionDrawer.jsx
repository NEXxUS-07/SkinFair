import { useEffect } from 'react'
import PdfButton from './PdfButton'
import { createPortal } from 'react-dom'
import { Link } from 'react-router-dom'
import { Calendar, Clock, FileText, MapPin, User, X } from 'lucide-react'
import FindCareCTA from './FindCareCTA'
import AskDoctor from './AskDoctor'
import ShareActions from './ShareActions'
import { ContactPatient, ReviewPanel, SecureShare, SpecialistConsult } from './CaseTools'
import { useAssistant } from '../context/AssistantContext'
import HeatmapViewer from './HeatmapViewer'
import Annotator from './Annotator'
import { useAuth } from '../context/AuthContext'
import { ClassBadge, Progress, RiskBadge } from './ui'
import { mediaUrl } from '../utils/api'
import { CLASS_META, CLASSES, fmtDate, pct } from '../utils/classes'

function ContactCard({ item }) {
  const { user } = useAuth()
  if (!item.owner_id || item.owner_id === user?.id || !['clinician', 'admin', 'super_admin'].includes(user?.role)) return null
  return <div className="rounded-2xl p-4 ring-1 ring-brand-500/30"><p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">Contact {item.user_name || 'the patient'}</p><ContactPatient item={item} /></div>
}

export default function PredictionDrawer({ item, onClose }) {
  const { user } = useAuth()
  const reviewer = ['clinician', 'admin', 'super_admin'].includes(user?.role)
  const { setContext } = useAssistant()
  useEffect(() => { if (item) setContext({ ...item, risk_level: item.risk_level || CLASS_META[item.predicted_class]?.risk }) }, [item, setContext])
  useEffect(() => {
    if (!item) return undefined
    const h = (e) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [item, onClose])
  useEffect(() => { if (item?._message) setTimeout(() => document.getElementById('drawer-message')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 250) }, [item])
  if (!item) return null
  const risk = item.risk_level || CLASS_META[item.predicted_class]?.risk
  const scores = item.all_class_scores || {}
  const sorted = CLASSES.filter((c) => scores[c] != null).sort((a, b) => scores[b] - scores[a])
  return createPortal(
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/40 backdrop-blur-[2px]" onClick={onClose}>
      <aside className="flex h-full w-full max-w-xl animate-slidein flex-col pt-[var(--sat)] pb-[var(--sab)] border-l border-line bg-surface shadow-pop" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3 border-b border-line px-6 py-4">
          <div>
            <div className="flex flex-wrap items-center gap-2"><ClassBadge cls={item.predicted_class} size="lg" />{risk && <RiskBadge risk={risk} />}</div>
            <p className="mt-1.5 text-sm text-muted">Confidence <span className="font-semibold text-ink">{pct(item.confidence)}</span></p>
          </div>
          <button onClick={onClose} className="rounded-lg p-1.5 text-muted hover:bg-subtle hover:text-ink" aria-label="Close"><X className="h-5 w-5" /></button>
        </div>
        <div className="flex-1 space-y-6 overflow-y-auto px-6 py-5">
          <HeatmapViewer image={item.image_url} heatmap={item.gradcam_image_url} />
          {item.id && (
            <div>
              <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">{reviewer ? 'Mark the photo (circle, arrow, text)' : "Doctor's marks"}</p>
              <Annotator predictionId={item.id} image={item.image_url} editable={reviewer} />
            </div>
          )}
          <div className="grid grid-cols-2 gap-3 text-sm">
            {[[User, 'Patient', item.patient_ref || '—', item.patient_age || item.patient_sex ? `${item.patient_age ?? '?'} y · ${item.patient_sex ?? '?'}` : null],
              [MapPin, 'Body site', item.lesion_site || '—'],
              [Calendar, 'Date', fmtDate(item.created_at)],
              [Clock, 'Processing', item.processing_time_ms ? `${(item.processing_time_ms / 1000).toFixed(1)} s` : '—']].map(([Icon, l, v, s]) => (
              <div key={l} className="rounded-xl bg-subtle p-3">
                <p className="flex items-center gap-1.5 text-xs text-muted"><Icon className="h-3.5 w-3.5" />{l}</p>
                <p className="mt-1 truncate font-medium text-ink">{v}</p>
                {s && <p className="text-xs text-muted">{s}</p>}
              </div>
            ))}
          </div>
          {sorted.length > 0 && (
            <div>
              <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">Class probabilities</p>
              <div className="space-y-2">
                {sorted.map((c) => (
                  <div key={c} className="flex items-center gap-3 text-sm">
                    <span className="w-36 truncate text-ink2">{CLASS_META[c].name}</span>
                    <Progress value={scores[c]} color={CLASS_META[c].color} className="h-2 flex-1" />
                    <span className="w-14 text-right tabular-nums text-ink">{pct(scores[c])}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
          {item.shap_image_url && (
            <div>
              <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">SHAP explanation</p>
              <img src={mediaUrl(item.shap_image_url)} alt="SHAP" className="w-full rounded-xl bg-white ring-1 ring-line" />
            </div>
          )}
          {item.all_class_scores && <ShareActions r={{ ...item, risk_level: risk }} />}
          {item.id && <div id="drawer-message"><AskDoctor predictionId={item.id} ownerId={item.owner_id} ownerName={item.user_name} /></div>}
          {item.id && item.owner_id && <ContactCard item={item} />}
          {item.id && <div className="rounded-2xl p-4 ring-1 ring-line"><p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">Doctor review</p><ReviewPanel predictionId={item.id} predicted={item.predicted_class} /></div>}
          {item.id && <div className="rounded-2xl p-4 ring-1 ring-line"><p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">Secure link</p><SecureShare predictionId={item.id} /></div>}
          {item.id && <div className="rounded-2xl p-4 ring-1 ring-line"><p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">Ask a specialist</p><SpecialistConsult predictionId={item.id} predicted={item.predicted_class} /></div>}
          {risk !== 'low' && <FindCareCTA urgency={risk} reason={`AI finding: ${CLASS_META[item.predicted_class]?.full} (${risk} risk)`} />}
          {item.notes && <div className="rounded-xl border border-line p-3 text-sm text-ink2"><p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">Notes</p>{item.notes}</div>}
        </div>
        <div className="flex gap-2 border-t border-line px-6 py-4">
          <Link to={`/report/${item.id}`} target="_blank" className="inline-flex flex-1 items-center justify-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700">
            <FileText className="h-4 w-4" /> Open clinical report
          </Link>
          <PdfButton id={item.id} createdAt={item.created_at} className="text-ink" />
        </div>
      </aside>
    </div>,
    document.body,
  )
}
