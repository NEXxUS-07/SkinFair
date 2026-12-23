import RecheckCard from '../components/RecheckCard'
import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ClipboardList, FileImage, Loader2, RotateCcw, ScanSearch, Share2 } from 'lucide-react'
import { shareCard } from '../utils/shareCard'
import { Button, Card, ErrorAlert, PageHeader } from '../components/ui'
import { errorMessage, historyApi, mediaUrl, predictApi } from '../utils/api'
import { getLast, lastFile, lastId, setLast, subscribe } from '../utils/lastResult'
import { useToast } from '../context/ToastContext'
import { useAssistant } from '../context/AssistantContext'
import { Results as LesionResults, ScreeningResult } from './Predict'
import AskDoctor from '../components/AskDoctor'
import { skinLabel } from '../utils/conditions'
import { pct } from '../utils/classes'

/** Results of the latest analysis on a page of their own (menu: Results). */
export default function ResultsPage() {
  const [st, setSt] = useState(getLast())
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const nav = useNavigate()
  const toast = useToast()
  const { setContext } = useAssistant()
  useEffect(() => subscribe(setSt), [])
  useEffect(() => { setContext(st.result) }, [st.result, setContext])
  // after a reload the photo is gone from memory: fetch the saved analysis again
  useEffect(() => {
    if (st.result) return
    const id = lastId()
    if (!id) return
    setLoading(true)
    historyApi.get(id).then((r) => setLast({ result: r })).catch(() => setLast({ result: null })).finally(() => setLoading(false))
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const r = st.result
  const [sharing, setSharing] = useState(false)
  const preview = st.preview || (r?.image_url ? mediaUrl(r.image_url) : null)

  // "Analyze as dermoscopic": run the 7-type lesion model on the same photo
  const force = async () => {
    setLoading(true); setError('')
    const file = await lastFile(mediaUrl)   // after a restart the photo comes back from the server
    if (!file) { setLoading(false); toast.info('Add the photo again', 'The photo is no longer available. Choose it again on New Analysis.'); nav('/predict'); return }
    try {
      const out = await predictApi.predict(file, { ...st.meta, force_dermoscopic: true })
      setLast({ result: out })
      toast.success('Analysed as a dermoscopic image')
    } catch (e) { setError(errorMessage(e)) } finally { setLoading(false) }
  }
  const save = async () => {
    const out = await historyApi.save(r.id, { saved: true, notes: st.meta?.notes || undefined })
    setLast({ result: out })
  }

  return (
    <div className="animate-fadein space-y-4" data-testid="results-page">
      <PageHeader title="Results" subtitle="The latest analysis, explained">
        {r?.id && r.analysis_type !== 'rejected' && <Button variant="secondary" data-testid="share-card" disabled={sharing} onClick={async () => {
          setSharing(true)
          try { const photo = (await lastFile(mediaUrl).catch(() => null)) || preview; const out = await shareCard(r, photo); if (out === 'saved') toast.success('Result card saved', 'Send the picture on WhatsApp or anywhere.') }
          catch (e) { toast.error('Could not make the card', errorMessage(e)) } finally { setSharing(false) }
        }}>{sharing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Share2 className="h-4 w-4" />} Share result</Button>}
        <Button variant="secondary" onClick={() => nav('/predict')}><FileImage className="h-4 w-4" /> Photo &amp; details</Button>
        <Button onClick={() => { setLast({ result: null, preview: null, file: null, meta: {} }); nav('/predict', { state: { fresh: true } }) }}><RotateCcw className="h-4 w-4" /> New analysis</Button>
      </PageHeader>
      {loading && <Card className="flex items-center justify-center gap-3 p-10 text-sm text-muted"><Loader2 className="h-5 w-5 animate-spin" /> Analysing…</Card>}
      {error && !loading && <ErrorAlert title="Analysis failed" message={error} onRetry={force} />}
      {!loading && !r && (
        <Card className="flex min-h-[360px] flex-col items-center justify-center p-10 text-center">
          <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-accent-soft text-accent"><ClipboardList className="h-7 w-7" /></span>
          <p className="mt-4 text-lg font-semibold text-ink">No results yet</p>
          <p className="mt-1 max-w-md text-sm text-muted">Analyse a photo and the result appears here. Earlier analyses are under <Link className="font-semibold text-accent" to="/history">Patients</Link>.</p>
          <Button className="mt-5" onClick={() => nav('/predict')}><ScanSearch className="h-4 w-4" /> New analysis</Button>
        </Card>
      )}
      {!loading && r && (r.analysis_type === 'clinical' || r.analysis_type === 'rejected'
        ? <ScreeningResult r={r} preview={preview} onForce={force} forcing={loading} />
        : <LesionResults r={r} preview={preview} onSave={save} onUpdate={(x) => setLast({ result: x })} />)}
      {!loading && r?.id && r.analysis_type !== 'rejected' && (
        <RecheckCard kind={r.analysis_type === 'clinical' ? 'skin' : 'lesion'} id={r.id} label={r.analysis_type === 'clinical' ? 'this skin area' : 'this spot'} />)}
      {!loading && r?.id && r.analysis_type !== 'rejected' && (
        r.analysis_type === 'clinical'
          ? <AskDoctor skinId={r.id} summary={r.skin_conditions?.[0] ? `${skinLabel(r.skin_conditions[0].name)} · ${pct(r.skin_conditions[0].probability, 0)}` : ''} />
          : <AskDoctor predictionId={r.id} />)}
    </div>
  )
}
