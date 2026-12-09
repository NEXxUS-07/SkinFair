import { QrCode } from '../components/QrCard'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Camera, CheckCircle2, Loader2, Smartphone, StopCircle, Wifi } from 'lucide-react'
import { Button, Card, CardHeader, ClassBadge, PageHeader, RiskBadge } from '../components/ui'
import { useToast } from '../context/ToastContext'
import { apiBase, errorMessage, historyApi, mediaUrl, remotecamApi } from '../utils/api'
import { CLASS_META, pct } from '../utils/classes'
import { desktop, isDesktop } from '../utils/desktop'
import { useLiveEvent } from '../utils/live'

/** Desktop: see the phone's camera live and analyse what it captures. */
export default function PhoneCamera() {
  const toast = useToast()
  const [sid, setSid] = useState(null)
  const [phase, setPhase] = useState('idle') // idle | waiting | live | analysing
  const [frame, setFrame] = useState('')
  const [results, setResults] = useState([])
  const [qr, setQr] = useState('')
  const [screens, setScreens] = useState(null)   // other signed-in screens of this account (phones) right now
  const [noAddress, setNoAddress] = useState(false)

  const start = async () => {
    try { const s = await remotecamApi.start(); setSid(s.id); setScreens(s.other_screens ?? null); setPhase('waiting'); setFrame('') } catch (e) { toast.error('Could not start', errorMessage(e)) }
  }
  const stop = async () => { if (sid) await remotecamApi.stop(sid).catch(() => {}); setSid(null); setPhase('idle'); setFrame('') }
  useEffect(() => () => { if (sid) remotecamApi.stop(sid).catch(() => {}) }, [sid])

  // a QR code with this computer's phone address (Wi-Fi or internet), for phones that are not signed in yet
  useEffect(() => {
    if (!sid || !isDesktop) { setQr(''); return }
    desktop.getSettings().then((s) => {
      const base = s.remote?.state === 'on' && s.remote.url ? s.remote.url : s.lan?.addresses?.[0] ? `http://${s.lan.addresses[0]}:${s.lan.port}` : ''
      setNoAddress(!base)
      if (!base) return setQr('')
      return setQr(`${base}/cam/${sid}`)
    }).catch(() => setQr(''))
  }, [sid])

  useLiveEvent(['remotecam.'], async (ev) => {
    if (ev.session !== sid) return
    if (ev.type === 'remotecam.joined') { setPhase('live'); toast.success('Phone connected') }
    if (ev.type === 'remotecam.frame') {
      // the phone is sending: show its camera as a continuous video stream
      setFrame(`${apiBase()}/api/remotecam/${sid}/stream?t=${Date.now()}`)
      setPhase((p) => (p === 'waiting' ? 'live' : p))
    }
    if (ev.type === 'remotecam.result') {
      setPhase('live')
      if (ev.id) {
        const r = await historyApi.get(ev.id).catch(() => null)
        if (r) setResults((x) => [{ kind: 'lesion', r }, ...x])
      } else if (ev.screening) setResults((x) => [{ kind: 'screen', r: ev.screening, at: Date.now() }, ...x])
    }
    if (ev.type === 'remotecam.ended') { setSid(null); setPhase('idle') }
  })

  const capture = async () => { setPhase('analysing'); try { await remotecamApi.capture(sid) } catch (e) { toast.error('Not sent', errorMessage(e)); setPhase('live') } }

  return (
    <div className="animate-fadein space-y-6">
      <PageHeader eyebrow="Clinical" title="Phone camera" subtitle="Use your phone as a camera for this computer: see it live here and analyse the photo it takes.">
        {sid ? <Button variant="danger" onClick={stop}><StopCircle className="h-4 w-4" /> End</Button> : <Button onClick={start}><Smartphone className="h-4 w-4" /> Connect my phone</Button>}
      </PageHeader>
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        <Card className="overflow-hidden">
          <div className="relative flex aspect-[4/3] items-center justify-center bg-slate-950 text-white">
            {frame ? <img key={frame} src={frame} alt="Live video from the phone" className="h-full w-full object-contain"
              onError={() => setTimeout(() => sid && setFrame(`${apiBase()}/api/remotecam/${sid}/stream?t=${Date.now()}`), 1000)} /> : (
              <div className="max-w-md space-y-3 p-8 text-center">
                <Smartphone className="mx-auto h-12 w-12 opacity-80" />
                {phase === 'idle' && <p className="text-lg font-bold">Press “Connect my phone”</p>}
                {phase === 'waiting' && <>
                  <p className="flex items-center justify-center gap-2 text-lg font-bold"><Loader2 className="h-5 w-5 animate-spin" /> Waiting for your phone…</p>
                  <p className="text-sm text-slate-300">Open the SkinFair app on your phone, signed in with this account: it asks “Use this phone as the camera?”. Tap <b>Open camera</b>.</p>
                  {screens === 0 && <p className="rounded-xl bg-amber-500/15 px-3 py-2 text-sm text-amber-200">No phone with this account has SkinFair open right now. Open the app on your phone and sign in with the same account: the question appears within a few seconds.</p>}
                  {noAddress && isDesktop && <p className="text-xs text-slate-400">To connect by scanning a code, turn on <b>Let phones on my Wi-Fi connect</b> (or <b>Phone from anywhere</b>) in Settings → Desktop.</p>}
                  {qr && <div className="pt-2"><div className="mx-auto w-fit rounded-[22px] bg-gradient-to-br from-emerald-400 via-brand-600 to-indigo-900 p-[3px]"><div className="rounded-[19px] bg-white p-2"><QrCode value={qr} size={150} /></div></div><p className="mt-1 text-xs text-slate-400">or scan this with the phone</p></div>}
                </>}
              </div>
            )}
            {frame && <span className="absolute left-3 top-3 inline-flex items-center gap-1.5 rounded-full bg-black/60 px-2.5 py-1 text-xs font-bold"><span className="h-2 w-2 animate-pulse rounded-full bg-red-500" /> LIVE FROM PHONE</span>}
            {phase === 'analysing' && <span className="absolute inset-x-0 bottom-4 mx-auto flex w-fit items-center gap-2 rounded-full bg-black/70 px-4 py-2 text-sm font-bold"><Loader2 className="h-4 w-4 animate-spin" /> Phone is taking the photo and analysing…</span>}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 p-4">
            <p className="flex items-center gap-2 text-sm text-muted"><Wifi className="h-4 w-4" /> {phase === 'live' || phase === 'analysing' ? 'Phone connected' : sid ? 'Not connected yet' : 'Off'}</p>
            <Button size="lg" onClick={capture} disabled={!sid || !frame || phase === 'analysing'}><Camera className="h-4 w-4" /> Capture &amp; analyse</Button>
          </div>
        </Card>
        <Card>
          <CardHeader icon={CheckCircle2} title="Results from the phone" subtitle="Newest first. Full analyses are saved to the patient history." />
          <div className="space-y-3 p-5">
            {!results.length && <p className="text-sm text-muted">Results appear here as soon as the phone sends a photo.</p>}
            {results.map((x, i) => x.kind === 'lesion' ? (
              <Link key={x.r.id} to={`/report/${x.r.id}`} className="flex items-center gap-3 rounded-2xl p-2 ring-1 ring-line hover:bg-subtle">
                <img src={mediaUrl(x.r.image_url)} alt="" className="h-16 w-16 rounded-xl object-cover" />
                <div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-1.5"><ClassBadge cls={x.r.predicted_class} /><RiskBadge risk={x.r.risk_level} short /></div>
                  <p className="truncate text-sm font-bold text-ink">{CLASS_META[x.r.predicted_class]?.full}</p><p className="text-xs text-muted">{pct(x.r.confidence)} · open the report</p></div>
              </Link>
            ) : (
              <div key={x.at + i} className="flex items-center gap-3 rounded-2xl p-2 ring-1 ring-line">
                <div className="relative h-16 w-16 flex-none overflow-hidden rounded-xl">
                  <img src={mediaUrl(x.r.image_url)} alt="" className="h-full w-full object-fill" />
                  {x.r.location?.point && <span title="Where the condition shows most" className="absolute h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-red-600 shadow"
                    style={{ left: `${x.r.location.point[0] * 100}%`, top: `${x.r.location.point[1] * 100}%` }} />}
                </div>
                <div className="min-w-0 flex-1 text-sm">
                  {x.r.analysis_type === 'rejected' ? <p className="font-bold text-ink">Not a skin photo: try again closer to the spot</p>
                    : <><p className="font-bold text-ink">{x.r.skin_conditions?.[0]?.name}</p><p className="text-xs text-muted">{pct(x.r.skin_conditions?.[0]?.probability || 0)} · everyday skin photo (24-condition check)</p>
                      {x.r.malignancy_risk?.flag && <p className="text-xs font-bold text-red-600">Possible skin cancer: see a dermatologist</p>}</>}
                </div>
              </div>
            ))}
          </div>
        </Card>
      </div>
    </div>
  )
}
