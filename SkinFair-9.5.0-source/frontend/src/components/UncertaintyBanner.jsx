import { HelpCircle, ShieldCheck } from 'lucide-react'

/** "Not sure" result from the backend uncertainty check (low confidence, model disagreement,
 *  unfamiliar image, poor photo quality). Shown above everything else when the model should not be trusted. */
export default function UncertaintyBanner({ u, compact = false, print = false }) {
  if (!u) return null
  if (u.status !== 'uncertain') {
    if (compact || print) return null
    return (
      <p className="flex items-center gap-1.5 text-[11px] text-muted"><ShieldCheck className="h-3.5 w-3.5 text-brand-500" />
        No automated warning was triggered. This does not rule out skin cancer.</p>
    )
  }
  const reasons = u.reasons || []
  if (print) {
    return (
      <section className="mt-5 rounded-lg border-l-4 border-amber-600 bg-amber-50 p-4 text-sm">
        <p className="font-semibold text-amber-900">Uncertain result: do not rely on the prediction below.</p>
        <ul className="mt-1 list-disc pl-5 text-amber-900">{reasons.map((r) => <li key={r.code}>{r.message}</li>)}</ul>
        <p className="mt-1 text-amber-800">Retake the image or have the lesion examined by a dermatologist.</p>
      </section>
    )
  }
  return (
    <div role="alert" className={`flex gap-3 rounded-2xl bg-amber-50 text-amber-900 ring-1 ring-amber-300 dark:bg-amber-500/10 dark:text-amber-100 dark:ring-amber-500/30 ${compact ? 'p-3 text-xs' : 'p-4 text-sm'}`}>
      <HelpCircle className={`${compact ? 'h-4 w-4' : 'h-5 w-5'} mt-0.5 flex-none`} />
      <div>
        <p className="font-semibold">Not sure: the AI should not be trusted for this image</p>
        {!compact && <ul className="mt-1 list-disc space-y-0.5 pl-5 opacity-90">{reasons.map((r) => <li key={r.code}>{r.message}</li>)}</ul>}
        {compact && <p className="opacity-90">{reasons.map((r) => r.message).join(' ')}</p>}
        {!compact && <p className="mt-1.5 opacity-90">Retake a sharp, well-lit dermoscopic photo, or ask a dermatologist to examine the lesion.</p>}
      </div>
    </div>
  )
}
