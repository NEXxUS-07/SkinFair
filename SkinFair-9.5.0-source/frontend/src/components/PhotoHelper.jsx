import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Camera, CheckCircle2, Focus, Ruler, Sun, X } from 'lucide-react'
import { cameraError, jpegBlob, openCamera } from '../utils/camera'
import { HINTS, frameQuality } from '../utils/liveQuality'

/** 9.11: a live camera with three lights (light, focus, distance). The button turns green when all are good; a photo
 *  can still be taken any time. Returns a File to onPhoto. */
export default function PhotoHelper({ onPhoto, onClose, onFallback }) {
  const video = useRef(null)
  const [q, setQ] = useState(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    let stream, timer, alive = true
    const small = document.createElement('canvas')
    small.width = 128; small.height = 96
    const ctx = small.getContext('2d', { willReadFrequently: true })
    openCamera({ face: 'environment', width: 3840, height: 2160, keepResolution: true }).then((s) => {
      if (!alive) { s.getTracks().forEach((t) => t.stop()); return }
      stream = s
      video.current.srcObject = s
      video.current.play().catch(() => {})
      timer = setInterval(() => {
        const v = video.current
        if (!v || !v.videoWidth) return
        ctx.drawImage(v, 0, 0, 128, 96)
        setQ(frameQuality(ctx.getImageData(0, 0, 128, 96).data, 128, 96))
      }, 350)
    }).catch((e) => setErr(cameraError(e)))
    return () => { alive = false; clearInterval(timer); stream?.getTracks().forEach((t) => t.stop()) }
  }, [])
  const shoot = async () => {
    const v = video.current
    if (!v?.videoWidth) return
    // a real still photo (full sensor resolution, autofocus) where the browser can take one, else the video frame
    try {
      const track = v.srcObject?.getVideoTracks?.()[0]
      if (track && typeof window.ImageCapture === 'function') {
        const blob = await new window.ImageCapture(track).takePhoto()
        if (blob?.size > 20000) { onPhoto(new File([blob], `photo-${Date.now()}.jpg`, { type: blob.type || 'image/jpeg' })); return }
      }
    } catch { /* fall back to the frame */ }
    const c = document.createElement('canvas')
    c.width = v.videoWidth; c.height = v.videoHeight
    c.getContext('2d').drawImage(v, 0, 0)
    const blob = await jpegBlob(c, 0.92)
    onPhoto(new File([blob], `photo-${Date.now()}.jpg`, { type: 'image/jpeg' }))
  }
  const items = q ? [[Sun, 'light'], [Focus, 'focus'], [Ruler, 'distance']] : []
  return createPortal(
    <div className="fixed inset-0 z-[80] flex flex-col bg-black" data-testid="photo-helper">
      <div className="relative flex-1 overflow-hidden">
        <video ref={video} playsInline muted className="h-full w-full object-cover" />
        <div className={`pointer-events-none absolute left-1/2 top-1/2 h-[46vmin] w-[46vmin] -translate-x-1/2 -translate-y-1/2 rounded-full border-4 transition ${q?.ok ? 'border-emerald-400' : 'border-white/70'}`} />
        <button type="button" onClick={onClose} className="absolute right-4 top-4 rounded-full bg-black/50 p-2 text-white" aria-label="Close camera"><X className="h-6 w-6" /></button>
        {err && (
          <div className="absolute inset-x-4 top-20 rounded-xl bg-red-600 p-3 text-sm font-semibold text-white">
            <p>{err}</p>
            {onFallback && <button type="button" onClick={onFallback} data-testid="helper-fallback" className="mt-2 rounded-lg bg-white px-3 py-1.5 text-sm font-bold text-red-700">Use the phone camera</button>}
          </div>
        )}
        <div className="absolute inset-x-0 bottom-4 flex flex-wrap justify-center gap-2 px-3">
          {items.map(([I, k]) => (
            <span key={k} data-testid={`helper-${k}`} className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-bold text-white ${q[k] === 'ok' ? 'bg-emerald-600/90' : 'bg-red-600/90'}`}>
              <I className="h-3.5 w-3.5" />{HINTS[k][q[k]]}
            </span>
          ))}
        </div>
      </div>
      <div className="flex items-center justify-center gap-4 bg-black p-5 pb-8">
        {onFallback && !err && <button type="button" onClick={onFallback} className="rounded-full bg-white/10 px-4 py-3 text-xs font-semibold text-white" data-testid="helper-native">Phone camera</button>}
        <button type="button" onClick={shoot} disabled={!!err} data-testid="helper-shoot"
          className={`flex h-16 items-center gap-2 rounded-full px-7 text-base font-bold text-white transition active:scale-95 ${q?.ok ? 'bg-emerald-600' : 'bg-white/20'}`}>
          {q?.ok ? <CheckCircle2 className="h-6 w-6" /> : <Camera className="h-6 w-6" />} {q?.ok ? 'Take photo now' : 'Take photo'}
        </button>
      </div>
    </div>,
    document.body,
  )
}
