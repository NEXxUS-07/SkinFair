import { useEffect, useRef, useState } from 'react'
import { Check, ChevronLeft, HelpCircle, Loader2, PenLine, Undo2, X } from 'lucide-react'
import { ClassBadge, Modal, RiskBadge } from './ui'
import { errorMessage, mediaUrl, reviewApi } from '../utils/api'
import { useToast } from '../context/ToastContext'
import { CLASS_META, fmtDate } from '../utils/classes'
import { playTone } from '../utils/sound'

const SWIPE_AT = 90         // px a card must travel to count as a decision
const pct = (v) => (v == null ? '—' : `${Math.round(v * 100)}%`)

/** Phone review queue: one case at a time as a card. Swipe right (or tap Confirm) when the model is right; swipe left
 *  (or tap Correct) to pick the right diagnosis. Inconclusive and Skip are buttons. The last decision can be undone. */
export default function SwipeReview({ items, onDone, onOpen }) {
  const toast = useToast()
  const [gone, setGone] = useState([])         // ids decided or skipped in this session
  const [dx, setDx] = useState(0)
  const [drag, setDrag] = useState(false)
  const [busy, setBusy] = useState(false)
  const [correct, setCorrect] = useState(null)
  const [last, setLast] = useState(null)
  const start = useRef(null)
  const left = items.filter((p) => !gone.includes(p.id))
  const p = left[0]
  const next = left[1]
  useEffect(() => { setDx(0) }, [p?.id])

  const save = async (item, status, reviewed_class = null) => {
    setBusy(true)
    try {
      await reviewApi.save(item.id, { status, reviewed_class, source: 'clinical', note: '' })
      setGone((g) => [...g, item.id]); setLast({ item, status }); playTone('done')
      toast.success(status === 'confirmed' ? 'Confirmed' : status === 'corrected' ? `Corrected to ${CLASS_META[reviewed_class]?.name || reviewed_class}` : 'Marked inconclusive')
      onDone?.()
    } catch (e) { toast.error('Review not saved', errorMessage(e)); setDx(0) } finally { setBusy(false) }
  }
  const undo = async () => {
    if (!last) return
    setBusy(true)
    try {
      await reviewApi.save(last.item.id, { status: 'pending', reviewed_class: null, source: 'clinical', note: '' })
      setGone((g) => g.filter((x) => x !== last.item.id)); setLast(null); onDone?.()
    } catch (e) { toast.error('Could not undo', errorMessage(e)) } finally { setBusy(false) }
  }
  const skip = () => { if (p) { setGone((g) => [...g, p.id]); setLast(null) } }

  const down = (e) => { if (busy) return; start.current = { x: e.clientX, y: e.clientY }; setDrag(true) }
  const move = (e) => { if (start.current) setDx(e.clientX - start.current.x) }
  const up = () => {
    if (!start.current) return
    start.current = null; setDrag(false)
    if (dx > SWIPE_AT) { setDx(window.innerWidth); save(p, 'confirmed') }
    else if (dx < -SWIPE_AT) { setDx(0); setCorrect(p) }
    else setDx(0)
  }

  if (!p) {
    return (
      <div className="flex flex-col items-center gap-3 px-6 py-14 text-center" data-testid="swipe-done">
        <span className="flex h-14 w-14 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-600"><Check className="h-7 w-7" /></span>
        <p className="text-base font-bold text-ink">All caught up</p>
        <p className="text-sm text-muted">{gone.length ? `You went through ${gone.length} case${gone.length === 1 ? '' : 's'}.` : 'Nothing is waiting for review.'}</p>
        {last && <button type="button" onClick={undo} className="btn-secondary h-10"><Undo2 className="h-4 w-4" /> Undo last</button>}
        {gone.length > 0 && <button type="button" onClick={() => setGone([])} className="text-xs font-semibold text-accent">Show skipped again</button>}
      </div>
    )
  }

  const tilt = Math.max(-12, Math.min(12, dx / 18))
  const yes = Math.min(1, Math.max(0, dx / SWIPE_AT))
  const no = Math.min(1, Math.max(0, -dx / SWIPE_AT))
  return (
    <div className="space-y-4 p-4" data-testid="swipe-review">
      <div className="flex items-center justify-between text-xs text-muted">
        <span><b className="text-ink">{left.length}</b> to review · swipe right to confirm, left to correct</span>
        {last && <button type="button" onClick={undo} disabled={busy} className="inline-flex items-center gap-1 font-semibold text-accent"><Undo2 className="h-3.5 w-3.5" /> Undo</button>}
      </div>
      <div className="relative h-[410px] select-none">
        {next && (
          <div className="absolute inset-0 scale-[.95] overflow-hidden rounded-[28px] bg-surface opacity-70 ring-1 ring-line">
            <img src={mediaUrl(next.image_url)} alt="" className="h-56 w-full object-cover" loading="lazy" />
          </div>
        )}
        <div
          data-testid="swipe-card"
          onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
          style={{ transform: `translateX(${dx}px) rotate(${tilt}deg)`, transition: drag ? 'none' : 'transform .28s cubic-bezier(.2,.8,.2,1)', touchAction: 'pan-y' }}
          className="absolute inset-0 overflow-hidden rounded-[28px] bg-surface shadow-[0_24px_60px_-28px_rgba(0,0,0,.5)] ring-1 ring-line">
          <div className="relative">
            <img src={mediaUrl(p.image_url)} alt="" draggable={false} className="pointer-events-none h-56 w-full object-cover" />
            <span style={{ opacity: yes }} className="absolute left-4 top-4 rotate-[-10deg] rounded-xl border-[3px] border-emerald-500 bg-white/80 px-3 py-1 text-lg font-black uppercase text-emerald-600">Confirm</span>
            <span style={{ opacity: no }} className="absolute right-4 top-4 rotate-[10deg] rounded-xl border-[3px] border-orange-500 bg-white/80 px-3 py-1 text-lg font-black uppercase text-orange-600">Correct</span>
          </div>
          <div className="space-y-2 p-4 text-sm">
            <div className="flex flex-wrap items-center gap-1.5"><ClassBadge cls={p.predicted_class} /><RiskBadge risk={p.risk_level} short /></div>
            <p className="text-base font-bold text-ink">{CLASS_META[p.predicted_class]?.full} · {pct(p.confidence)}</p>
            <p className="text-xs text-muted">{p.patient_ref || 'No patient ref'} · {p.lesion_site || 'site not set'} · {fmtDate(p.created_at)}</p>
            <p className="text-xs text-muted">By {p.user_name || 'deleted user'}</p>
            <button type="button" onPointerDown={(e) => e.stopPropagation()} onClick={() => onOpen?.(p)} className="text-xs font-semibold text-accent">Open full case</button>
          </div>
        </div>
      </div>
      <div className="flex items-center justify-center gap-4">
        <button type="button" aria-label="Correct the diagnosis" disabled={busy} onClick={() => setCorrect(p)} className="flex h-16 w-16 items-center justify-center rounded-full bg-surface text-orange-600 shadow-card ring-1 ring-line active:scale-95"><X className="h-7 w-7" /></button>
        <button type="button" aria-label="Skip for now" disabled={busy} onClick={skip} className="flex h-11 w-11 items-center justify-center rounded-full bg-surface text-muted ring-1 ring-line active:scale-95"><ChevronLeft className="h-5 w-5 rotate-180" /></button>
        <button type="button" aria-label="Inconclusive" disabled={busy} onClick={() => save(p, 'inconclusive')} className="flex h-11 w-11 items-center justify-center rounded-full bg-surface text-muted ring-1 ring-line active:scale-95"><HelpCircle className="h-5 w-5" /></button>
        <button type="button" aria-label="Confirm the result" disabled={busy} onClick={() => save(p, 'confirmed')} className="flex h-16 w-16 items-center justify-center rounded-full bg-emerald-500 text-white shadow-button active:scale-95">{busy ? <Loader2 className="h-6 w-6 animate-spin" /> : <Check className="h-7 w-7" />}</button>
      </div>
      <Modal open={!!correct} onClose={() => setCorrect(null)} title="What is the right diagnosis?">
        <div className="grid gap-2 p-3" data-testid="correct-sheet">
          {Object.entries(CLASS_META).filter(([c]) => c !== correct?.predicted_class).map(([c, m]) => (
            <button key={c} type="button" disabled={busy} onClick={() => { const it = correct; setCorrect(null); save(it, 'corrected', c) }}
              className="flex items-center gap-3 rounded-2xl bg-subtle px-4 py-3 text-left text-sm ring-1 ring-line active:scale-[.99]">
              <PenLine className="h-4 w-4 text-accent" /><span className="font-semibold text-ink">{m.full}</span><span className="ml-auto text-xs text-muted">{c}</span>
            </button>
          ))}
        </div>
      </Modal>
    </div>
  )
}
