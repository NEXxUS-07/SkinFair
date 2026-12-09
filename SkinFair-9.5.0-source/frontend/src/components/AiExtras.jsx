import { useState } from 'react'
import { Bot, FileText, Loader2, ScanEye } from 'lucide-react'
import { useToast } from '../context/ToastContext'
import { assistantApi, errorMessage } from '../utils/api'
import { CLASS_META } from '../utils/classes'
import { Badge, Button, Segmented } from './ui'

/** Advisory label from a local vision model (admin console → Local AI). Never replaces the classifier's result. */
export function SecondOpinion({ so }) {
  if (!so) return null
  const name = CLASS_META[so.label]?.name || so.label
  const pct = (v) => `${Math.round(v * 100)}%`
  return (
    <div className="rounded-2xl border border-dashed border-line p-4 text-sm">
      <p className="flex flex-wrap items-center gap-2 font-medium text-ink"><ScanEye className="h-4 w-4 text-accent" /> Second opinion (local vision model)
        <Badge tone={so.agrees ? 'green' : 'amber'}>{so.agrees ? 'agrees' : 'disagrees'}</Badge></p>
      <p className="mt-1 text-ink2"><b>{name}</b> · {pct(so.confidence)} — {so.reason}</p>
      <p className="mt-2 text-xs text-muted">
        {so.evaluated
          ? `On the HAM10000 test sample this model reached ${pct(so.eval_balanced_accuracy)} balanced accuracy vs ${pct(so.classifier_balanced_accuracy)} for SkinFair's classifier.`
          : 'This model has not been evaluated on dermoscopy images here. Treat it as a curiosity, not evidence.'} {so.model}
      </p>
    </div>
  )
}

/** Clinician note or patient-friendly summary of a saved analysis. */
export function SummaryCard({ predictionId }) {
  const toast = useToast()
  const [audience, setAudience] = useState('clinician')
  const [busy, setBusy] = useState(false)
  const [out, setOut] = useState(null)
  const run = async () => {
    setBusy(true)
    try { setOut(await assistantApi.summary(predictionId, audience)) } catch (e) { toast.error('Summary failed', errorMessage(e)) } finally { setBusy(false) }
  }
  const copy = () => { navigator.clipboard?.writeText(`${out.summary}\n\n${out.next_steps.map((s) => `- ${s}`).join('\n')}`); toast.success('Copied') }
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Segmented value={audience} onChange={(v) => { setAudience(v); setOut(null) }} options={[['clinician', 'Clinician note'], ['patient', 'For the patient']]} />
        <Button size="sm" onClick={run} disabled={busy}>{busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileText className="h-3.5 w-3.5" />} Write summary</Button>
      </div>
      {out && (
        <div className="rounded-2xl bg-subtle p-4 text-sm text-ink2">
          <p className="whitespace-pre-line" dangerouslySetInnerHTML={{ __html: out.summary.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>') }} />
          {out.next_steps.length > 0 && <ul className="mt-2 list-disc pl-5">{out.next_steps.map((s) => <li key={s}>{s}</li>)}</ul>}
          <div className="mt-3 flex items-center justify-between text-xs text-muted">
            <span className="flex items-center gap-1"><Bot className="h-3.5 w-3.5" /> {out.source === 'ollama' ? 'Written by the local AI model' : 'Standard template'}</span>
            <button onClick={copy} className="font-semibold text-accent hover:underline">Copy</button>
          </div>
        </div>
      )}
    </div>
  )
}
