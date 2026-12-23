import { useState } from 'react'
import { useAuth } from '../context/AuthContext'
import { CheckCircle2, Download, Loader2 } from 'lucide-react'
import { reviewApi, skinApi } from '../utils/api'
import { saveFile } from '../utils/download'
import { parseTime } from '../utils/clock'
import { useToast } from '../context/ToastContext'

/** Saves the analysis (lesion; or with `skin`, an everyday skin-photo analysis) as a one-page A4 PDF directly (no print dialog). `variant="tile"` fits the result actions grid. */
function PdfButtonInner({ id, createdAt, variant = 'button', className = '', skin = false }) {
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)
  const run = async () => {
    setBusy(true)
    try {
      const day = parseTime(createdAt || Date.now()).toISOString().slice(0, 10).replace(/-/g, '')
      const blob = skin ? await skinApi.pdf(id) : await reviewApi.reportPdf(id)
      const where = await saveFile(blob, `SkinFair-${skin ? 'skin-' : ''}report-${day}-${String(id).slice(0, 6).toUpperCase()}.pdf`)
      setDone(true)
      toast.success('PDF saved', where)
    } catch { toast.error('Could not create the PDF', 'Please try again.') } finally { setBusy(false) }
  }
  const Icon = busy ? Loader2 : done ? CheckCircle2 : Download
  if (variant === 'tile') {
    return (
      <button type="button" onClick={run} disabled={busy} className={`group rounded-xl border border-line p-4 text-left transition hover:border-brand-300 hover:bg-subtle disabled:opacity-70 ${className}`}>
        <Icon className={`h-5 w-5 ${busy ? 'animate-spin' : ''} ${done ? 'text-emerald-500' : 'text-accent'}`} />
        <p className="mt-3 text-sm font-semibold text-ink">Doctor report (PDF)</p>
        <p className="mt-0.5 text-xs text-muted">Photo, heat map, results and the history of this spot</p>
      </button>
    )
  }
  return (
    <button type="button" onClick={run} disabled={busy} className={`inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-medium ring-1 ring-line hover:bg-subtle disabled:opacity-60 ${className}`}>
      <Icon className={`h-4 w-4 ${busy ? 'animate-spin' : ''}`} /> {skin ? 'Report (PDF)' : 'Doctor report (PDF)'}
    </button>
  )
}

/** Hidden when an administrator switched this feature off for the user's role (Admin → Features per role). */
export default function PdfButton(props) {
  const { can } = useAuth()
  return can('pdf_report') ? <PdfButtonInner {...props} /> : null
}
