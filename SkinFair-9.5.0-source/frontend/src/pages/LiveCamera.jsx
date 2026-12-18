import { alignment } from '../utils/alignment'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { AlertTriangle, Camera, CameraOff, Flashlight, Info, Lightbulb, Loader2, Pause, Play, RefreshCw, ScanSearch, SwitchCamera, Zap, ZoomIn } from 'lucide-react'
import { Badge, Button, Card, CardHeader, ClassBadge, PageHeader, Progress, RiskBadge } from '../components/ui'
import UncertaintyBanner from '../components/UncertaintyBanner'
import { useAssistant } from '../context/AssistantContext'
import { useToast } from '../context/ToastContext'
import { errorMessage, predictApi } from '../utils/api'
import { cameraError, jpegBlob, listCameras, openCamera } from '../utils/camera'
import { CLASS_META, CLASSES, SAFETY_THRESHOLD, pct } from '../utils/classes'
import { CONDITIONS, IMAGE_TYPES, URGENCY } from '../utils/conditions'

const WINDOW = 6          // frames used for smoothing
const INTERVAL = 400      // ms between frames sent to the server (~0.1 s server time per frame)
const CROP = 384          // px, square centre crop sent to the server

/** The square under the white guide box, in video pixels (the video is shown with object-cover). */
// digital zoom (phones whose camera does not offer optical zoom): the preview is enlarged and the analysed square shrinks
let digitalZoom = 1
function guideRect(v) {
  const cw = v.clientWidth || v.videoWidth
  const ch = v.clientHeight || v.videoHeight
  const scale = Math.max(cw / v.videoWidth, ch / v.videoHeight)
  const side = Math.min((0.8 * Math.min(cw, ch)) / scale, v.videoWidth, v.videoHeight) / digitalZoom
  return { sx: (v.videoWidth - side) / 2, sy: (v.videoHeight - side) / 2, side }
}

/** Fast client-side quality metrics on a small grayscale copy. */
function frameQuality(ctx, size) {
  const d = ctx.getImageData(0, 0, size, size).data
  let sum = 0
  const g = new Float32Array(size * size)
  for (let i = 0; i < g.length; i++) { g[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2]; sum += g[i] }
  const mean = sum / g.length
  let lap = 0
  let n = 0
  for (let y = 1; y < size - 1; y += 2) for (let x = 1; x < size - 1; x += 2) {
    const i = y * size + x
    const l = g[i - 1] + g[i + 1] + g[i - size] + g[i + size] - 4 * g[i]
    lap += l * l
    n++
  }
  const sharp = lap / n
  return { brightness: mean / 255, sharp, ok: mean > 45 && mean < 225 && sharp > 20, hint: mean <= 45 ? 'Too dark — add light' : mean >= 225 ? 'Too bright — reduce glare' : sharp <= 20 ? 'Blurry — hold steady / move closer' : 'Good' }
}

export default function LiveCamera({ embedded = false, onCapture }) {
  const videoRef = useRef(null)
  const canvasRef = useRef(null)
  const smallRef = useRef(null)
  const streamRef = useRef(null)
  const busyRef = useRef(false)
  const historyRef = useRef([])
  const failsRef = useRef(0)
  const badRef = useRef(0)
  const autoRef = useRef(false)
  const [running, setRunning] = useState(false)
  const [paused, setPaused] = useState(false)
  const [facing, setFacing] = useState('environment')
  const [error, setError] = useState('')
  const [quality, setQuality] = useState(null)
  const [live, setLive] = useState(null)
  const [latency, setLatency] = useState(null)
  const [capturing, setCapturing] = useState(false)
  const TOUCH = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches
  const [auto, setAuto] = useState(TOUCH)   // phones: capture by itself when the picture is right
  const [voice, setVoice] = useState(false)
  const [coachCheck, setCoachCheck] = useState(null) // server photo check of a recent frame (spot size / position)
  const [torch, setTorch] = useState(null) // null = not supported
  const [zoom, setZoom] = useState(null)   // { min, max, step, value } when supported
  const [cameras, setCameras] = useState([])
  const [camId, setCamId] = useState('')
  const toast = useToast()
  const nav = useNavigate()
  const { setContext } = useAssistant()

  const stop = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop())
    streamRef.current = null
    setRunning(false)
  }, [])

  const start = useCallback(async (face = facing, deviceId = camId) => {
    setError('')
    try {
      stop()
      const s = await openCamera({ face, deviceId })
      streamRef.current = s
      videoRef.current.srcObject = s
      await videoRef.current.play()
      historyRef.current = []
      autoRef.current = false
      const track = s.getVideoTracks()[0]
      const caps = track?.getCapabilities?.() || {}
      setTorch(caps.torch ? false : null)
      digitalZoom = 1
      setZoom(caps.zoom ? { min: caps.zoom.min, max: Math.min(caps.zoom.max, 8), step: caps.zoom.step || 0.1, value: track.getSettings?.().zoom || caps.zoom.min }
        : { min: 1, max: 4, step: 0.1, value: 1, digital: true })
      setLive(null)
      setRunning(true)
      setPaused(false)
      setCameras(await listCameras())          // names are only available after permission
      setCamId(track?.getSettings?.().deviceId || deviceId || '')
    } catch (e) {
      setError(cameraError(e))
    }
  }, [facing, camId, stop])

  useEffect(() => () => stop(), [stop])

  // grab the centre square of the video frame into the canvas
  const grab = () => {
    const v = videoRef.current
    const c = canvasRef.current
    if (!v?.videoWidth) return false
    const { sx, sy, side } = guideRect(v)
    c.width = CROP
    c.height = CROP
    c.getContext('2d').drawImage(v, sx, sy, side, side, 0, 0, CROP, CROP)
    const sm = smallRef.current
    sm.width = 96
    sm.height = 96
    const sctx = sm.getContext('2d', { willReadFrequently: true })
    sctx.drawImage(c, 0, 0, 96, 96)
    const q = frameQuality(sctx, 96)
    setQuality(q)
    return q
  }

  // live loop
  useEffect(() => {
    if (!running || paused) return undefined
    const ctrl = new AbortController()
    // pace the analysis to this computer: wait about twice as long as the last answer took (at least INTERVAL),
    // so the AI never hogs the processor and the video stays smooth
    let timer = null
    let stopped = false
    const next = (ms = INTERVAL) => { if (!stopped) timer = setTimeout(tick, ms) }
    const tick = () => {
      if (busyRef.current) { next(); return }
      const q = grab()
      if (!q) { next(); return }
      // blurry or badly lit frames are not sent: they would only add noise to the result
      if (!q.ok) { badRef.current += 1; if (badRef.current >= 4) { historyRef.current = []; setLive((l) => (l ? { ...l, frames: 0, smooth: l.smooth && { ...l.smooth, stability: 0 } } : l)) } next(); return }
      badRef.current = 0
      busyRef.current = true
      const t0 = performance.now()
      ;(async (blob) => {
        try {
          const r = await predictApi.live(blob, ctrl.signal)
          setLatency(Math.round(performance.now() - t0))
          failsRef.current = 0
          setError('')
          const h = historyRef.current
          h.push(r)
          if (h.length > WINDOW) h.shift()
          // smoothing: majority vote on image type, mean probabilities over dermoscopic frames
          const types = h.reduce((a, x) => ({ ...a, [x.image_type]: (a[x.image_type] || 0) + 1 }), {})
          const type = Object.entries(types).sort((a, b) => b[1] - a[1])[0][0]
          const derm = h.filter((x) => x.all_class_scores)
          let smooth = null
          if (type === 'dermoscopic' && derm.length) {
            const avg = Object.fromEntries(CLASSES.map((c) => [c, derm.reduce((s, x) => s + x.all_class_scores[c], 0) / derm.length]))
            const top = derm.filter(x => x.predicted_class === "mel").length > derm.length / 2 ? "mel" : CLASSES.reduce((a, b) => (avg[a] >= avg[b] ? a : b))
            const agree = derm.filter((x) => x.predicted_class === top).length
            // "not sure" when most recent dermoscopic frames were flagged by the backend uncertainty check
            const flagged = derm.filter((x) => x.uncertainty?.status === 'uncertain')
            const uncertainty = flagged.length * 2 > derm.length ? { status: 'uncertain', reasons: flagged.at(-1).uncertainty.reasons } : null
            smooth = { predicted_class: top, confidence: avg[top], all_class_scores: avg, risk_level: CLASS_META[top].risk, stability: agree / h.length, uncertainty }
          }
          const conds = type === 'skin_photo' ? h.filter((x) => x.skin_conditions).at(-1)?.skin_conditions : null
          const next = { type, smooth, conds, frames: h.length, ms: r.processing_time_ms }
          setLive(next)
          setContext(smooth || (conds ? { skin_conditions: conds } : null))
        } catch (e) {
          // a single slow/failed frame is normal (e.g. model warm-up); only report repeated failures
          if (e.name !== 'CanceledError' && e.code !== 'ERR_CANCELED' && ++failsRef.current >= 3) setError(errorMessage(e))
        } finally {
          busyRef.current = false
          next(Math.min(1500, Math.max(INTERVAL, Math.round((performance.now() - t0) * 2))))
        }
      })(jpegBlob(canvasRef.current, 0.85))
    }
    next()
    return () => { stopped = true; clearTimeout(timer); ctrl.abort() }
  }, [running, paused, setContext])

  // hardware controls (Android Chrome / the app): torch and optical zoom
  const track = () => streamRef.current?.getVideoTracks()[0]
  const toggleTorch = async () => {
    try { await track().applyConstraints({ advanced: [{ torch: !torch }] }); setTorch(!torch) } catch { setTorch(null) }
  }
  const setZoomValue = async (v) => {
    const z = zoom
    if (!z) return
    const val = Math.min(z.max, Math.max(z.min, Math.round(v / z.step) * z.step))
    setZoom((o) => ({ ...o, value: val }))
    if (z.digital) { digitalZoom = val; return }
    try { await track().applyConstraints({ advanced: [{ zoom: val }] }) } catch { /* unsupported */ }
  }
  // pinch with two fingers on the preview to zoom
  const pinch = useRef(null)
  const dist = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY)
  const onTouchStart = (e) => { if (e.touches.length === 2 && zoom) pinch.current = { d: dist(e.touches), v: zoom.value } }
  const onTouchMove = (e) => {
    if (e.touches.length !== 2 || !pinch.current) return
    e.preventDefault()
    setZoomValue(pinch.current.v * (dist(e.touches) / pinch.current.d))
  }
  const onTouchEnd = () => { pinch.current = null }

  // Take several full-size frames over about a second and keep the sharpest one
  const capture = async () => {
    const v = videoRef.current
    if (!v?.videoWidth) return
    setCapturing(true)
    const { sx, sy, side } = guideRect(v)
    const probe = document.createElement('canvas')
    probe.width = 128
    probe.height = 128
    const pctx = probe.getContext('2d', { willReadFrequently: true })
    let best = null
    for (let i = 0; i < 6; i++) {
      const c = document.createElement('canvas')
      c.width = side
      c.height = side
      c.getContext('2d').drawImage(v, sx, sy, side, side, 0, 0, side, side)
      pctx.drawImage(c, 0, 0, 128, 128)
      const q = frameQuality(pctx, 128)
      const score = q.sharp * (q.ok ? 1 : 0.3)
      if (!best || score > best.score) best = { c, score }
      await new Promise((r) => setTimeout(r, 160))
    }
    best.c.toBlob((blob) => {
      setCapturing(false)
      if (!blob) return toast.error('Capture failed')
      stop()
      const f = new File([blob], `camera_${Date.now()}.jpg`, { type: 'image/jpeg' })
      if (onCapture) onCapture(f)
      else nav('/predict', { state: { file: f } })
    }, 'image/jpeg', 0.92)
  }

  // Once per second: is the spot big enough and in the middle? (server photo check on the analysed square)
  useEffect(() => {
    setCoachCheck(null)
    if (!running || paused) return undefined
    let busy = false
    const ctrl = new AbortController()
    const id = setInterval(() => {
      if (busy || !canvasRef.current?.width) return
      busy = true
      predictApi.check(new File([jpegBlob(canvasRef.current, 0.85)], 'frame.jpg', { type: 'image/jpeg' }), ctrl.signal)
        .then(value => { if (!ctrl.signal.aborted) setCoachCheck(value) })
        .catch(() => { if (!ctrl.signal.aborted) setCoachCheck(null) }).finally(() => { busy = false })
    }, 1000)
    return () => { clearInterval(id); ctrl.abort() }
  }, [running, paused, facing, camId, zoom?.value])

  useEffect(() => {
    if (!coachCheck) return
    const expiry = setTimeout(() => setCoachCheck(null), 2500)
    return () => clearTimeout(expiry)
  }, [coachCheck])
  const target = alignment(coachCheck?.measures?.lesion, facing === 'user')
  const s = live?.smooth
  // "steady" = enough good frames that agree; 0..1, shown as a meter
  const steady = live?.type === 'dermoscopic' && s ? Math.min(1, (live.frames / WINDOW)) * s.stability : live?.type === 'skin_photo' ? Math.min(1, (live?.frames || 0) / WINDOW) : 0
  const placement = (coachCheck?.issues || []).find((i) => ['no_spot', 'too_far', 'too_close', 'off_centre', 'glare'].includes(i.code))
  const ready = running && !paused && quality?.ok && steady >= 0.8 && !!target && !placement && !target.hint
  // one clear instruction at a time
  const coach = !running ? '' : paused ? 'Paused'
    : quality && !quality.ok ? quality.hint
      : placement ? ({ no_spot: 'Point the camera at the spot', too_far: 'Move closer to the spot', too_close: 'Move back a little', off_centre: target?.hint || 'Put the spot in the middle of the circle', glare: 'Tilt the phone: there is glare' }[placement.code])
        : ready ? 'Aligned, hold still…' : 'Hold steady…'
  const lastSaid = useRef({ text: '', at: 0 })
  useEffect(() => {
    if (!voice || !coach || !window.speechSynthesis) return
    const now = Date.now()
    if (coach === lastSaid.current.text || now - lastSaid.current.at < 2500) return
    lastSaid.current = { text: coach, at: now }
    try { window.speechSynthesis.cancel(); window.speechSynthesis.speak(new SpeechSynthesisUtterance(coach.replace('…', ''))) } catch { /* no speech */ }
  }, [coach, voice])
  useEffect(() => { if (ready) { try { navigator.vibrate?.(60) } catch { /* not supported */ } } }, [ready])
  useEffect(() => {
    if (auto && ready && !capturing && !autoRef.current) { autoRef.current = true; capture() }
  }, [auto, ready]) // eslint-disable-line react-hooks/exhaustive-deps
  const alts = s ? Object.entries(s.all_class_scores).filter(([c, p]) => c !== s.predicted_class && CLASS_META[c].risk === 'high' && p >= SAFETY_THRESHOLD) : []
  const topCond = live?.conds?.[0]
  const condInfo = topCond && CONDITIONS[topCond.name]

  return (
    <div className="animate-fadein space-y-3 sm:space-y-6">
      {embedded ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="hidden max-w-xl text-sm text-muted sm:block">Point the camera at the skin. The AI checks the picture and predicts live; press capture for the full analysis.</p>
          <div className="flex w-full justify-end gap-2 sm:w-auto">
            {running && <Button size="sm" variant="secondary" onClick={() => setPaused((p) => !p)}>{paused ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />} {paused ? 'Resume' : 'Pause'}</Button>}
            {running ? <Button size="sm" variant="danger" onClick={stop}><CameraOff className="h-4 w-4" /> Stop camera</Button> : <Button size="sm" onClick={() => start()}><Camera className="h-4 w-4" /> Start camera</Button>}
          </div>
        </div>
      ) : (
      <PageHeader eyebrow="Clinical" title="Live camera analysis" subtitle="Point your camera (or a phone dermatoscope) at the skin. The AI checks image quality and predicts in real time, smoothed over the last few frames.">
        {running && <Button variant="secondary" onClick={() => setPaused((p) => !p)}>{paused ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />} {paused ? 'Resume' : 'Pause'}</Button>}
        {running ? <Button variant="danger" onClick={stop}><CameraOff className="h-4 w-4" /> Stop camera</Button> : <Button onClick={() => start()}><Camera className="h-4 w-4" /> Start camera</Button>}
      </PageHeader>
      )}

      {error && (
        <div className="flex items-start gap-3 rounded-xl bg-red-50 p-4 text-sm text-red-800 ring-1 ring-red-200 dark:bg-red-500/10 dark:text-red-200 dark:ring-red-500/20">
          <AlertTriangle className="mt-0.5 h-5 w-5 flex-none" /><p className="flex-1">{error}</p>
          <button onClick={() => { setError(''); start() }} className="inline-flex items-center gap-1 font-semibold"><RefreshCw className="h-4 w-4" /> Retry</button>
        </div>
      )}

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
        <Card className="self-start overflow-hidden">
          <div style={{ containerType: "size" }} className="live-cam relative h-[calc(100dvh-var(--sat,0px)-var(--sab,0px)-345px)] min-h-[240px] w-full touch-none overflow-hidden bg-slate-950 sm:h-auto sm:min-h-0 sm:aspect-video" onTouchStart={onTouchStart} onTouchMove={onTouchMove} onTouchEnd={onTouchEnd}>
            <video ref={videoRef} playsInline muted className="h-full w-full object-cover transition-transform duration-100"
              style={{ transform: `${facing === 'user' ? 'scaleX(-1) ' : ''}scale(${zoom?.digital ? zoom.value : 1})` }} />
            {!running && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 text-center text-white">
                <div className="flex h-16 w-16 items-center justify-center rounded-3xl bg-white/10 ring-1 ring-white/20"><Camera className="h-8 w-8" /></div>
                <div><p className="text-lg font-semibold">Camera is off</p><p className="text-sm text-slate-300">Your video stays on this device. Only small frames are sent for analysis and nothing is stored.</p></div>
                <Button onClick={() => start()}><Camera className="h-4 w-4" /> Start camera</Button>
              </div>
            )}
            {running && (
              <>
                {/* guide box = the region that is analysed */}
                <div style={{ width: "80cqmin" }} className="pointer-events-none absolute left-1/2 top-1/2 aspect-square w-[80%] -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] border-dashed border-white/85 shadow-[0_0_0_9999px_rgba(0,0,0,0.4)]">
                  {target && !paused && <svg aria-label="Estimated spot boundary" role="img" viewBox="0 0 1 1" className="absolute inset-0 h-full w-full">
                    <polygon points={target.points} fill="#22d3ee18" stroke="#22d3ee" strokeWidth=".007" />
                  </svg>}
                  <div className="absolute left-1/2 top-1/2 h-6 w-6 -translate-x-1/2 -translate-y-1/2"><div className="absolute left-1/2 h-full w-px bg-white/70" /><div className="absolute top-1/2 h-px w-full bg-white/70" /></div>
                </div>
                <div className="absolute left-3 top-3 flex flex-wrap gap-2">
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-black/60 px-2.5 py-1 text-xs font-semibold text-white backdrop-blur"><span className={`h-2 w-2 rounded-full ${paused ? 'bg-amber-400' : 'animate-pulse bg-red-500'}`} /> {paused ? 'PAUSED' : 'LIVE'}</span>
                  {latency != null && <span className="inline-flex items-center gap-1 rounded-full bg-black/60 px-2.5 py-1 text-xs text-white backdrop-blur"><Zap className="h-3 w-3" /> {latency} ms</span>}
                  {quality && <span className={`rounded-full px-2.5 py-1 text-xs font-medium backdrop-blur ${quality.ok ? 'bg-emerald-500/80 text-white' : 'bg-amber-500/90 text-white'}`}>{quality.hint}</span>}
                </div>
                {zoom && (
                  <div className="absolute right-3 top-1/2 flex -translate-y-1/2 flex-col items-center gap-2">
                    <label className="flex flex-col items-center gap-1 rounded-full bg-black/60 px-1.5 py-3 text-white backdrop-blur">
                      <ZoomIn className="h-4 w-4" />
                      <input type="range" aria-label="Zoom" min={zoom.min} max={zoom.max} step={zoom.step} value={zoom.value} onChange={(e) => setZoomValue(Number(e.target.value))}
                        className="h-28 w-1.5 cursor-pointer accent-white [writing-mode:vertical-lr] [direction:rtl]" />
                      <span className="text-[10px] font-bold tabular-nums">{zoom.value.toFixed(1)}×</span>
                    </label>
                    <div className="flex flex-col gap-1.5">
                      {[1, 2, 3].filter((x) => x >= zoom.min && x <= zoom.max).map((x) => (
                        <button key={x} type="button" onClick={() => setZoomValue(x)} aria-label={`Zoom ${x} times`}
                          className={`h-9 w-9 rounded-full text-xs font-extrabold backdrop-blur transition active:scale-90 ${Math.abs(zoom.value - x) < 0.15 ? 'bg-white text-slate-900' : 'bg-black/60 text-white'}`}>{x}×</button>
                      ))}
                    </div>
                  </div>
                )}
                <div className="absolute bottom-20 left-1/2 -translate-x-1/2 whitespace-nowrap">
                  <span role="status" aria-live="polite" className={`rounded-full px-4 py-2 text-sm font-extrabold shadow-lg backdrop-blur transition-colors ${ready ? 'bg-emerald-500 text-white' : placement || (quality && !quality.ok) ? 'bg-amber-500/95 text-white' : 'bg-black/65 text-white'}`}>
                    {coach}{!ready && coach === 'Hold steady…' ? ` ${Math.round(steady * 100)}%` : ''}
                  </span>
                </div>
                {alts.length > 0 && (
                  <div className="absolute left-3 right-14 top-12 rounded-xl bg-red-600/90 px-3 py-1.5 text-[11px] font-bold text-white backdrop-blur sm:hidden">
                    Cannot rule out: {alts.map(([c]) => CLASS_META[c].name).join(', ')}. Capture for the full analysis.</div>
                )}
                {s && (
                  <div className="absolute bottom-3 left-3 right-3 flex items-center justify-between gap-3 rounded-xl bg-black/65 px-4 py-3 text-white backdrop-blur">
                    <div className="min-w-0"><p className="truncate text-sm font-semibold">{CLASS_META[s.predicted_class].full}</p><p className="text-xs text-slate-300">{pct(s.confidence)} · stability {Math.round(s.stability * 100)}%</p></div>
                    <RiskBadge risk={s.risk_level} short />
                  </div>
                )}
                <div className="absolute right-3 top-3 flex gap-2">
                  {torch !== null && <button onClick={toggleTorch} className={`rounded-full p-2 backdrop-blur ${torch ? 'bg-amber-400 text-black' : 'bg-black/60 text-white hover:bg-black/80'}`} aria-label={torch ? 'Turn the light off' : 'Turn the light on'}><Flashlight className="h-4 w-4" /></button>}
                  {cameras.length > 1 && !TOUCH
                    ? <select value={camId} onChange={(e) => { setCamId(e.target.value); start(facing, e.target.value) }} aria-label="Choose camera"
                        className="max-w-[11rem] rounded-full border-0 bg-black/60 px-3 py-1.5 text-xs font-medium text-white backdrop-blur">
                        {cameras.map((c) => <option key={c.id} value={c.id} className="text-black">{c.label}</option>)}
                      </select>
                    : <button onClick={() => { const f = facing === 'environment' ? 'user' : 'environment'; setFacing(f); start(f, '') }} className="rounded-full bg-black/60 p-2 text-white backdrop-blur hover:bg-black/80" aria-label="Switch camera"><SwitchCamera className="h-4 w-4" /></button>}
                </div>
              </>
            )}
          </div>
          <canvas ref={canvasRef} className="hidden" />
          <canvas ref={smallRef} className="hidden" />
          <div className="space-y-3 p-3 sm:flex sm:flex-wrap sm:items-center sm:justify-between sm:gap-3 sm:space-y-0 sm:p-4">
            <div className="min-w-0 flex-1">
              <div className="mb-1.5 h-1.5 overflow-hidden rounded-full bg-subtle"><div className={`h-full rounded-full transition-all ${ready ? 'bg-emerald-500' : 'bg-amber-400'}`} style={{ width: `${Math.round(steady * 100)}%` }} /></div>
              <p className="hidden text-xs text-muted sm:block">Only sharp, well-lit frames inside the circle are used · {live?.frames || 0}/{WINDOW}</p>
              <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 sm:mt-2">
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-ink2"><input type="checkbox" className="h-4 w-4 accent-brand-600" checked={auto} onChange={(e) => { setAuto(e.target.checked); autoRef.current = false }} /> <span className="sm:hidden">Auto capture</span><span className="hidden sm:inline">Capture automatically when the picture is right</span></label>
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-ink2"><input type="checkbox" className="h-4 w-4 accent-brand-600" checked={voice} onChange={(e) => setVoice(e.target.checked)} /> <span className="sm:hidden">Voice</span><span className="hidden sm:inline">Spoken guidance</span></label>
                <span className="ml-auto text-[11px] font-semibold tabular-nums text-muted sm:hidden">{live?.frames || 0}/{WINDOW} frames</span>
              </div>
            </div>
            <Button size="lg" onClick={capture} disabled={!running || capturing}
              className={`h-14 w-full !rounded-2xl !text-base sm:h-auto sm:w-auto sm:!rounded-full sm:!text-sm ${ready ? 'animate-pulse' : ''}`}>
              {capturing ? <Loader2 className="h-5 w-5 animate-spin" /> : <ScanSearch className="h-5 w-5" />} {capturing ? 'Picking the sharpest frame…' : 'Capture & full analysis'}</Button>
          </div>
        </Card>

        <div className="hidden space-y-4 sm:block">
          <Card>
            <CardHeader icon={ScanSearch} title="Live result" subtitle={live ? `Detected: ${IMAGE_TYPES[live.type]}` : 'Waiting for frames…'} />
            <div className="p-5">
              {!live && <p className="text-sm text-muted">Start the camera and hold the lesion inside the box for 3–4 seconds.</p>}
              {live?.type === 'not_skin' && <div className="flex gap-2 rounded-xl bg-subtle p-4 text-sm text-ink2"><Info className="h-4 w-4 flex-none text-accent" /> No skin detected — point the camera at the skin area.</div>}
              {s && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center gap-2"><ClassBadge cls={s.predicted_class} size="lg" /><RiskBadge risk={s.risk_level} /></div>
                  {s.uncertainty && <div className="mt-2"><UncertaintyBanner u={s.uncertainty} compact /></div>}
                  <div className="space-y-2">
                    {Object.entries(s.all_class_scores).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([c, p]) => (
                      <div key={c} className="flex items-center gap-3 text-sm"><span className="w-36 truncate text-ink2">{CLASS_META[c].name}</span><Progress value={p} color={CLASS_META[c].color} className="h-2 flex-1" /><span className="w-12 text-right tabular-nums text-ink">{pct(p, 0)}</span></div>
                    ))}
                  </div>
                  {s.stability < 0.67 && <p className="flex items-center gap-1.5 text-xs text-amber-600"><AlertTriangle className="h-3.5 w-3.5" /> Prediction not stable yet — hold the camera still.</p>}
                  {alts.length > 0 && <div className="rounded-xl bg-red-50 p-3 text-xs text-red-800 ring-1 ring-red-200 dark:bg-red-500/10 dark:text-red-200 dark:ring-red-500/20"><b>Safety net:</b> {alts.map(([c, p]) => `${CLASS_META[c].name} ${pct(p)}`).join(', ')} cannot be ruled out — capture for a full analysis and see a dermatologist.</div>}
                </div>
              )}
              {live?.type === 'skin_photo' && topCond && (
                <div className="space-y-3">
                  <p className="text-lg font-semibold text-ink">{topCond.name === 'Healthy skin' ? 'No visible condition' : topCond.name}</p>
                  <div className="flex gap-2"><Badge tone="accent">{pct(topCond.probability)}</Badge>{condInfo && <Badge tone={URGENCY[condInfo.urgency].tone}>{URGENCY[condInfo.urgency].label}</Badge>}</div>
                  {live.conds.slice(1, 4).map((c) => <div key={c.name} className="flex justify-between text-sm text-ink2"><span className="truncate pr-2">{c.name}</span><span className="tabular-nums">{pct(c.probability, 0)}</span></div>)}
                  <p className="text-xs text-muted">Regular-camera photo → 24-condition skin screen. For moles, a dermatoscope attachment gives the specific 7-class lesion analysis.</p>
                </div>
              )}
            </div>
          </Card>
          <Card className="p-5">
            <p className="mb-2 flex items-center gap-2 text-sm font-semibold text-ink"><Lightbulb className="h-4 w-4 text-amber-500" /> Tips for an accurate result</p>
            <ul className="list-disc space-y-1 pl-5 text-sm text-ink2">
              <li>Bright, even light without glare or shadows</li>
              <li>Hold 5–10 cm away; use macro mode or a clip-on dermatoscope lens if you have one</li>
              <li>Put the spot in the middle of the circle, about 10 cm away, and keep still for 3–4 seconds</li>
              <li>Follow the instruction on the screen until it says <b>Aligned, hold still</b>; capture takes six frames and keeps the sharpest for the full analysis (heat map, report, history)</li>
            </ul>
            <p className="mt-3 text-[11px] text-muted">Live results are a quick preview from single frames — they are less reliable than the full analysis and are not a diagnosis.</p>
          </Card>
        </div>
      </div>
    </div>
  )
}
