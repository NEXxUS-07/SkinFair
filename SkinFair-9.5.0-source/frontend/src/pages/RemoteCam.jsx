import { cameraError, jpegBlob, openCamera } from '../utils/camera'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { Camera, CheckCircle2, Loader2, Monitor, SwitchCamera, X } from 'lucide-react'
import { errorMessage, predictApi, remotecamApi } from '../utils/api'
import { CLASS_META } from '../utils/classes'
import { startLive, stopLive, useLiveEvent } from '../utils/live'

const COACH = { no_spot: 'Point at the spot', too_far: 'Move closer', too_close: 'Move back a little', off_centre: 'Put the spot in the circle', glare: 'Tilt: there is glare', blurry: 'Hold still', dark: 'More light please', bright: 'Too bright' }

/** Phone: full-screen camera that streams to the computer and sends the captured photo for analysis. */
export default function RemoteCam() {
  const { sid } = useParams()
  const nav = useNavigate()
  const video = useRef(null)
  const stream = useRef(null)
  const [facing, setFacing] = useState('environment')
  const [state, setState] = useState('starting') // starting | live | sending | sent | error | ended
  const [msg, setMsg] = useState('')
  const [coach, setCoach] = useState('Point at the spot')
  const [last, setLast] = useState(null)

  const square = (size) => {
    const v = video.current
    if (!v?.videoWidth) return null
    const side = Math.min(v.videoWidth, v.videoHeight) * 0.8
    const c = document.createElement('canvas')
    c.width = c.height = size || side
    c.getContext('2d').drawImage(v, (v.videoWidth - side) / 2, (v.videoHeight - side) / 2, side, side, 0, 0, c.width, c.height)
    return c
  }
  const blob = (c, q) => new Promise((res) => c.toBlob(res, 'image/jpeg', q))

  const open = useCallback(async (face) => {
    try {
      stream.current?.getTracks().forEach((t) => t.stop())
      const s = await openCamera({ face, width: 1920, height: 1080 })
      stream.current = s
      video.current.srcObject = s
      await video.current.play()
      setState('live')
    } catch (e) {
      setState('error'); setMsg(cameraError(e))
    }
  }, [])

  useEffect(() => { startLive(); return () => stopLive() }, []) // this page is outside the app frame: own live connection
  useEffect(() => {
    remotecamApi.join(sid).then(() => open(facing)).catch((e) => { setState('ended'); setMsg(errorMessage(e)) })
    return () => stream.current?.getTracks().forEach((t) => t.stop())
  }, [sid]) // eslint-disable-line react-hooks/exhaustive-deps

  // live video to the computer: the next frame is sent as soon as the previous one has arrived (up to ~12 a
  // second; fewer on a slow connection, never piling up), and the photo check for coaching runs on its own, so it
  // never holds the video back
  useEffect(() => {
    if (state !== 'live') return undefined
    let stopped = false
    let checking = false
    let lastCheck = 0
    const loop = async () => {
      while (!stopped) {
        const t0 = performance.now()
        const c = square(480)
        if (c) {
          try {
            const b = jpegBlob(c, 0.55)
            await remotecamApi.frame(sid, b)
            if (!checking && performance.now() - lastCheck > 2000) {
              checking = true
              lastCheck = performance.now()
              predictApi.check(new File([b], 'f.jpg', { type: 'image/jpeg' })).then((r) => {
                const issue = (r.issues || []).find((i) => COACH[i.code])
                setCoach(issue ? COACH[issue.code] : 'Perfect: press capture')
              }).catch(() => {}).finally(() => { checking = false })
            }
          } catch (e) {
            if (e?.response?.status === 404) { setState('ended'); setMsg('The computer ended the session.'); return }
            await new Promise((r) => setTimeout(r, 500))   // network hiccup: try again shortly
          }
        }
        const wait = 80 - (performance.now() - t0)
        await new Promise((r) => setTimeout(r, Math.max(0, wait)))
      }
    }
    loop()
    return () => { stopped = true }
  }, [state, sid])

  const capture = useCallback(async () => {
    if (state !== 'live') return
    setState('sending')
    try {
      let best = null
      for (let i = 0; i < 5; i++) { // keep the sharpest of five frames
        const c = square()
        const g = c.getContext('2d', { willReadFrequently: true }).getImageData(c.width / 4, c.height / 4, c.width / 2, c.height / 2).data
        let sum = 0
        for (let k = 4; k < g.length - 4; k += 16) sum += Math.abs(g[k] - g[k - 4])
        if (!best || sum > best.s) best = { c, s: sum }
        await new Promise((r) => setTimeout(r, 120))
      }
      const file = new File([await blob(best.c, 0.92)], `phone_${Date.now()}.jpg`, { type: 'image/jpeg' })
      const r = await predictApi.predict(file, { remote_session: sid })
      setLast(r); setState('sent')
      try { navigator.vibrate?.(60) } catch { /* not supported */ }
    } catch (e) { setMsg(errorMessage(e)); setState('live') }
  }, [state, sid])

  useLiveEvent(['remotecam.'], (ev) => {
    if (ev.session !== sid) return
    if (ev.type === 'remotecam.capture') capture()
    if (ev.type === 'remotecam.ended') { setState('ended'); setMsg('The computer ended the session.') }
  })

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-black text-white" style={{ paddingTop: 'var(--sat, 0px)', paddingBottom: 'var(--sab, 0px)' }}>
      <div className="flex items-center justify-between px-4 py-3">
        <p className="flex items-center gap-2 text-sm font-bold"><Monitor className="h-4 w-4" /> Camera for your computer</p>
        <button type="button" onClick={() => nav('/')} className="rounded-full bg-white/10 p-2" aria-label="Close"><X className="h-5 w-5" /></button>
      </div>
      <div className="relative min-h-0 flex-1">
        <video ref={video} playsInline muted className={`h-full w-full object-cover ${facing === 'user' ? '-scale-x-100' : ''}`} />
        <div className="pointer-events-none absolute left-1/2 top-1/2 aspect-square w-[80%] -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] border-dashed border-white/85 shadow-[0_0_0_9999px_rgba(0,0,0,0.4)]" />
        {state === 'live' && <p role="status" className="absolute inset-x-0 top-4 mx-auto w-fit rounded-full bg-black/70 px-4 py-2 text-base font-extrabold">{coach}</p>}
        {(state === 'starting' || state === 'sending') && <p className="absolute inset-x-0 top-1/2 mx-auto flex w-fit items-center gap-2 rounded-full bg-black/75 px-4 py-2 font-bold"><Loader2 className="h-5 w-5 animate-spin" /> {state === 'sending' ? 'Analysing…' : 'Starting the camera…'}</p>}
        {(state === 'error' || state === 'ended') && <div className="absolute inset-0 flex items-center justify-center p-8 text-center"><p className="rounded-2xl bg-black/80 p-5 font-semibold">{msg}</p></div>}
        {state === 'sent' && last && (
          <div className="absolute inset-x-4 bottom-4 rounded-2xl bg-white p-4 text-slate-900">
            <p className="flex items-center gap-2 font-extrabold text-emerald-700"><CheckCircle2 className="h-5 w-5" /> Sent: the result is on your computer</p>
            <p className="mt-1 text-sm">{last.predicted_class ? CLASS_META[last.predicted_class]?.full : last.skin_conditions?.[0]?.name || last.message}</p>
            <button type="button" onClick={() => { setLast(null); setState('live') }} className="mt-3 w-full rounded-full bg-emerald-600 py-2.5 font-bold text-white">Take another</button>
          </div>
        )}
      </div>
      <div className="flex items-center justify-around px-6 py-5">
        <button type="button" onClick={() => { const f = facing === 'environment' ? 'user' : 'environment'; setFacing(f); open(f) }} className="rounded-full bg-white/10 p-3" aria-label="Switch camera"><SwitchCamera className="h-6 w-6" /></button>
        <button type="button" onClick={capture} disabled={state !== 'live'} aria-label="Capture and analyse" className="flex h-20 w-20 items-center justify-center rounded-full bg-white text-slate-900 ring-4 ring-white/40 disabled:opacity-50"><Camera className="h-8 w-8" /></button>
        <span className="w-12" />
      </div>
    </div>
  )
}
