import RecheckCard from '../components/RecheckCard'
import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { Loader2 } from 'lucide-react'
import { Card, ErrorAlert, PageHeader } from '../components/ui'
import api, { errorMessage, mediaUrl } from '../utils/api'
import { fmtDate } from '../utils/classes'
import { ScreeningResult } from './Predict'
import AskDoctor from '../components/AskDoctor'

/** A saved everyday skin-photo analysis (opened from the care team's notification, or from the history). */
export default function SkinAnalysis() {
  const { id } = useParams()
  const [r, setR] = useState(null)
  const [err, setErr] = useState('')
  useEffect(() => { api.get(`/skin-analyses/${id}`).then((x) => setR(x.data)).catch((e) => setErr(errorMessage(e))) }, [id])
  return (
    <div className="animate-fadein space-y-4" data-testid="skin-analysis-page">
      <PageHeader title="Skin-photo analysis" subtitle={r ? `${r.owner?.name || 'Patient'} · ${fmtDate(r.created_at)}` : 'Loading…'} />
      {err && <ErrorAlert message={err} />}
      {!r && !err && <Card className="flex items-center justify-center gap-3 p-10 text-sm text-muted"><Loader2 className="h-5 w-5 animate-spin" /> Loading…</Card>}
      {r && <ScreeningResult r={r} preview={mediaUrl(r.image_url)} />}
      {r && <RecheckCard kind="skin" id={id} label="this skin area" />}
      {r && <AskDoctor skinId={id} ownerId={r.owner?.id} ownerName={r.owner?.name} />}
    </div>
  )
}
