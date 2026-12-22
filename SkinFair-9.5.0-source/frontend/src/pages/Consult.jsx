import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { CheckCircle2, Clock, ExternalLink, FileText, MessageSquare, PhoneOff, Video } from 'lucide-react'
import { Button, Card, ErrorAlert, PageHeader, RiskBadge, Skeleton } from '../components/ui'
import { useAuth } from '../context/AuthContext'
import { useToast } from '../context/ToastContext'
import useAsync from '../hooks/useAsync'
import { appointmentApi, errorMessage, mediaUrl } from '../utils/api'
import { fmtDate } from '../utils/classes'

const STAFF = ['clinician', 'admin', 'super_admin']

/** 9.10 in-app video consult: the private Jitsi room inside SkinFair, with the case (photo, AI result, notes) beside
 *  it, a timer, and "Finish" for the doctor. The room name is long and random; no account is needed. */
export default function Consult() {
  const { id } = useParams()
  const { user } = useAuth()
  const toast = useToast()
  const nav = useNavigate()
  const { data: a, loading, error, reload } = useAsync(() => appointmentApi.get(id), [id])
  const [joined, setJoined] = useState(false)
  const [secs, setSecs] = useState(0)
  useEffect(() => {
    if (!joined) return undefined
    const t = setInterval(() => setSecs((s) => s + 1), 1000)
    return () => clearInterval(t)
  }, [joined])

  if (error) return <ErrorAlert message={error} onRetry={reload} />
  if (loading || !a) return <Skeleton className="h-[70vh]" />
  const room = /^https:\/\/meet\.jit\.si\//.test(a.location || '') ? a.location : null
  const doctor = STAFF.includes(user?.role)
  const other = a.mine ? (a.doctor?.name || 'your doctor') : a.patient?.name
  const name = encodeURIComponent(JSON.stringify(user?.full_name || 'SkinFair user'))
  const src = room && `${room}#userInfo.displayName=${name}&config.prejoinPageEnabled=true&config.disableDeepLinking=true&interfaceConfig.MOBILE_APP_PROMO=false`
  const finish = async () => {
    try { await appointmentApi.done(a.id); toast.success('Consult finished', 'Marked as done'); nav('/appointments') } catch (e) { toast.error('Not saved', errorMessage(e)) }
  }
  const mm = String(Math.floor(secs / 60)).padStart(2, '0')
  const ss = String(secs % 60).padStart(2, '0')

  return (
    <div className="space-y-4" data-testid="consult-page">
      <PageHeader eyebrow="Video consult" title={`Consult with ${other}`} subtitle={a.scheduled_at ? `${fmtDate(a.scheduled_at)} · ${a.duration_min} min` : 'Video check-up'} />
      {!room ? (
        <Card className="p-6 text-sm text-muted">This check-up has no video room. {a.status !== 'scheduled' ? 'It is not booked yet.' : 'Ask the doctor to move it to a video call.'}</Card>
      ) : (
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
          <Card className="overflow-hidden p-0">
            <div className="flex items-center gap-3 border-b border-line px-4 py-3">
              <span className="relative flex h-9 w-9 items-center justify-center rounded-2xl bg-brand-600 text-white"><Video className="h-4 w-4" />
                {joined && <span className="absolute -right-0.5 -top-0.5 h-3 w-3 animate-pulse rounded-full bg-red-500 ring-2 ring-surface" />}</span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-bold text-ink">{joined ? 'In the call' : 'Ready to join'}</p>
                <p className="text-xs text-muted">Private room · camera and microphone ask for permission first</p>
              </div>
              {joined && <span className="inline-flex items-center gap-1 rounded-full bg-subtle px-3 py-1 font-mono text-sm tabular-nums text-ink" data-testid="consult-timer"><Clock className="h-3.5 w-3.5" /> {mm}:{ss}</span>}
              <a href={room} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs font-semibold text-accent"><ExternalLink className="h-3.5 w-3.5" /> Browser</a>
            </div>
            {joined ? (
              <iframe title="Video consult" src={src} data-testid="consult-frame" className="h-[62vh] min-h-[420px] w-full bg-black"
                allow="camera; microphone; display-capture; autoplay; fullscreen; clipboard-write" allowFullScreen />
            ) : (
              <div className="flex h-[62vh] min-h-[420px] flex-col items-center justify-center gap-4 bg-gradient-to-br from-[#0B0B0C] to-[#1a1210] p-6 text-center text-white">
                <span className="flex h-20 w-20 items-center justify-center rounded-full bg-brand-600/90 shadow-[0_0_0_12px_rgb(var(--ember)/.15)]"><Video className="h-9 w-9" /></span>
                <p className="text-lg font-bold">Join the video consult with {other}</p>
                <p className="max-w-sm text-sm text-white/70">Find a quiet, well-lit place. Have the spot ready to show on camera.</p>
                <Button onClick={() => setJoined(true)} data-testid="consult-join"><Video className="h-4 w-4" /> Join now</Button>
              </div>
            )}
            {joined && (
              <div className="flex flex-wrap items-center gap-2 border-t border-line px-4 py-3">
                <Button variant="secondary" onClick={() => { setJoined(false); setSecs(0) }}><PhoneOff className="h-4 w-4" /> Leave</Button>
                {doctor && a.for_me && a.status === 'scheduled' && <Button onClick={finish}><CheckCircle2 className="h-4 w-4" /> Finish consult</Button>}
              </div>
            )}
          </Card>
          <div className="space-y-4">
            <Card className="p-4" data-testid="consult-case">
              <p className="text-xs font-bold uppercase tracking-wide text-muted">The case</p>
              {a.case ? (
                <>
                  {a.case.image_url && <img src={mediaUrl(a.case.image_url)} alt="" className="mt-3 aspect-square w-full rounded-2xl object-cover ring-1 ring-line" />}
                  <p className="mt-3 text-lg font-extrabold text-ink">{a.case.class_name}</p>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted">
                    {a.case.risk && <RiskBadge risk={a.case.risk} short />}
                    {a.case.confidence != null && <span>{Math.round(a.case.confidence * 100)}% AI</span>}
                    {a.case.lesion_site && <span>· {a.case.lesion_site}</span>}
                    {a.case.patient_ref && <span>· {a.case.patient_ref}</span>}
                  </div>
                  {a.case.notes && <p className="mt-2 rounded-xl bg-subtle p-2 text-xs text-ink2">{a.case.notes}</p>}
                  <div className="mt-3 flex gap-2">
                    <Link to={`/report/${a.case.id}`} className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-full bg-subtle px-3 py-2 text-xs font-semibold text-ink ring-1 ring-line"><FileText className="h-3.5 w-3.5" /> Report</Link>
                    <Link to={`/report/${a.case.id}?chat=1`} className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-full bg-subtle px-3 py-2 text-xs font-semibold text-ink ring-1 ring-line"><MessageSquare className="h-3.5 w-3.5" /> Chat</Link>
                  </div>
                </>
              ) : <p className="mt-2 text-sm text-muted">No analysis is linked to this check-up.</p>}
            </Card>
            {a.reason && <Card className="p-4"><p className="text-xs font-bold uppercase tracking-wide text-muted">Reason</p><p className="mt-1 text-sm text-ink2">“{a.reason}”</p></Card>}
            <p className="px-1 text-[11px] text-muted">The call runs on Jitsi Meet (free, encrypted in transit). Nothing of the call is recorded or stored by SkinFair.</p>
          </div>
        </div>
      )}
    </div>
  )
}
