import { cameraError, openCamera } from '../utils/camera'
import { useEffect, useRef, useState } from 'react'
import { Loader2, X } from 'lucide-react'
import jsQR from 'jsqr'

/** Full-screen camera view that reads a QR code (the code shown in SkinFair on the computer). */
export default function QrScanner({ onResult, onClose }) {
  const video = useRef(null)
  const canvas = useRef(null)
  const [error, setError] = useState('')
  const [ready, setReady] = useState(false)

  useEffect(() => {
    let stream = null
    let raf = 0
    let done = false
    const tick = () => {
      const v = video.current
      const c = canvas.current
      if (!done && v && c && v.readyState >= 2 && v.videoWidth) {
        const w = 480
        const h = Math.round((v.videoHeight / v.videoWidth) * w)
        c.width = w
        c.height = h
        const ctx = c.getContext('2d', { willReadFrequently: true })
        ctx.drawImage(v, 0, 0, w, h)
        const code = jsQR(ctx.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: 'dontInvert' })
        if (code?.data) {
          done = true
          onResult(code.data)
          return
        }
      }
      raf = requestAnimationFrame(tick)
    }
    openCamera({ face: 'environment', width: 1280, height: 720 })
      .then((s) => {
        stream = s
        if (video.current) {
          video.current.srcObject = s
          video.current.play().catch(() => {})
          setReady(true)
          raf = requestAnimationFrame(tick)
        }
      })
      .catch((e) => setError(`${cameraError(e)} You can also type the address instead.`))
    return () => { done = true; cancelAnimationFrame(raf); stream?.getTracks().forEach((t) => t.stop()) }
  }, [onResult])

  return (
    <div className="fixed inset-0 z-[95] flex flex-col bg-black pt-[var(--sat)] pb-[var(--sab)]" role="dialog" aria-modal="true" aria-label="Scan the QR code">
      <div className="flex items-center justify-between p-4 text-white">
        <p className="text-lg font-bold">Scan the QR code</p>
        <button onClick={onClose} aria-label="Close" className="rounded-full bg-white/10 p-2"><X className="h-6 w-6" /></button>
      </div>
      <div className="relative flex flex-1 items-center justify-center overflow-hidden">
        <video ref={video} playsInline muted className="h-full w-full object-cover" />
        {!ready && !error && <Loader2 className="absolute h-10 w-10 animate-spin text-white" />}
        <div className="pointer-events-none absolute h-64 w-64 rounded-3xl border-4 border-white/90 shadow-[0_0_0_9999px_rgba(0,0,0,.45)]" />
        {error && <p className="absolute inset-x-6 rounded-2xl bg-white p-4 text-center text-sm text-ink">{error}</p>}
      </div>
      <p className="p-5 text-center text-sm text-white/80">On the computer: SkinFair → Settings → Desktop → Phones on my Wi-Fi. Point the camera at the code.</p>
      <canvas ref={canvas} className="hidden" />
    </div>
  )
}
