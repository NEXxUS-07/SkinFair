import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Flashlight, ImagePlus, Keyboard, Loader2, X } from 'lucide-react'

const FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128']
const valid = (c) => /^\d{8,14}$/.test(c)

/** 10.2 live barcode scanner: the phone's own reader when it has one (fast), else ZXing; photo and typing as backups. */
export default function BarcodeScanner({ onCode, onClose }) {
  const video = useRef(null)
  const gal = useRef(null)
  const stop = useRef(() => {})
  const [err, setErr] = useState('')
  const [torch, setTorch] = useState(null)        // null: not supported
  const [typing, setTyping] = useState(false)
  const [digits, setDigits] = useState('')
  const [busy, setBusy] = useState(false)
  const found = useRef(false)

  const hit = (code) => {
    const c = String(code || '').replace(/\D/g, '')
    if (found.current || !valid(c)) return
    found.current = true
    try { navigator.vibrate?.(30) } catch { /* ignore */ }
    stop.current(); onCode(c)
  }

  useEffect(() => {
    let alive = true, raf = 0, stream = null, zx = null
    const start = async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false })
        if (!alive) { stream.getTracks().forEach((t) => t.stop()); return }
        const v = video.current; v.srcObject = stream; await v.play()
        const track = stream.getVideoTracks()[0]
        try { if (track.getCapabilities?.().torch) setTorch(false) } catch { /* ignore */ }
        if ('BarcodeDetector' in window) {
          const ok = await window.BarcodeDetector.getSupportedFormats?.().catch(() => []) || []
          const det = new window.BarcodeDetector({ formats: FORMATS.filter((f) => !ok.length || ok.includes(f)) })
          let last = 0
          const loop = async (t) => {
            if (!alive || found.current) return
            if (t - last > 120 && v.readyState >= 2) { last = t; try { const r = await det.detect(v); if (r[0]) hit(r[0].rawValue) } catch { /* next frame */ } }
            raf = requestAnimationFrame(loop)
          }
          raf = requestAnimationFrame(loop)
        } else {
          const { BrowserMultiFormatReader } = await import('@zxing/browser')
          zx = await new BrowserMultiFormatReader().decodeFromVideoElement(v, (r) => { if (r) hit(r.getText()) })
        }
      } catch (e) {
        setErr(e?.name === 'NotAllowedError' ? 'Camera permission is off. Allow the camera for SkinFair, or type the number under the barcode.' : 'The camera could not start. Type the number under the barcode, or use a photo.')
        setTyping(true)
      }
    }
    stop.current = () => { cancelAnimationFrame(raf); try { zx?.stop() } catch { /* ignore */ } stream?.getTracks().forEach((t) => t.stop()) }
    start()
    return () => { alive = false; stop.current() }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const flip = async () => {
    const track = video.current?.srcObject?.getVideoTracks?.()[0]
    try { await track.applyConstraints({ advanced: [{ torch: !torch }] }); setTorch(!torch) } catch { setTorch(null) }
  }
  const fromPhoto = async (file) => {
    if (!file) return
    setBusy(true); setErr('')
    try {
      const url = URL.createObjectURL(file)
      let code = ''
      if ('BarcodeDetector' in window) {
        const img = await createImageBitmap(file); const r = await new window.BarcodeDetector({ formats: FORMATS }).detect(img); code = r[0]?.rawValue || ''
      }
      if (!code) { const { BrowserMultiFormatReader } = await import('@zxing/browser'); code = (await new BrowserMultiFormatReader().decodeFromImageUrl(url)).getText() }
      URL.revokeObjectURL(url); hit(code)
      if (!found.current) setErr('No barcode found in that photo. Try again closer, or type the number.')
    } catch { setErr('No barcode found in that photo. Try again closer, or type the number.') } finally { setBusy(false) }
  }

  return createPortal(
    <div className="fixed inset-0 z-[130] flex flex-col bg-black text-white" role="dialog" aria-label="Scan a barcode" data-testid="barcode-scanner">
      <video ref={video} playsInline muted className="absolute inset-0 h-full w-full object-cover" />
      <div className="bc-mask pointer-events-none absolute inset-0" />
      <div className="relative flex items-center justify-between px-4 pt-[calc(14px+var(--sat,0px))]">
        <button type="button" onClick={() => { stop.current(); onClose() }} className="press flex h-11 w-11 items-center justify-center rounded-full bg-black/50 backdrop-blur" aria-label="Close"><X className="h-5 w-5" /></button>
        <p className="rounded-full bg-black/50 px-3.5 py-1.5 text-[13px] font-bold backdrop-blur">Scan the product barcode</p>
        {torch !== null ? <button type="button" onClick={flip} aria-pressed={torch} className={`press flex h-11 w-11 items-center justify-center rounded-full backdrop-blur ${torch ? 'bg-amber-400 text-black' : 'bg-black/50'}`} aria-label="Torch"><Flashlight className="h-5 w-5" /></button> : <span className="w-11" />}
      </div>
      <div className="relative flex flex-1 items-center justify-center">
        <div className="bc-frame relative h-[34vmin] max-h-[200px] min-h-[140px] w-[78vmin] max-w-[420px]"><i className="bc-line" /></div>
      </div>
      <div className="relative space-y-3 px-4 pb-[calc(22px+var(--sab,0px))]">
        {err && <p className="rounded-2xl bg-black/60 px-3.5 py-2.5 text-center text-[13px] font-semibold backdrop-blur" data-testid="barcode-error">{err}</p>}
        {typing ? (
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); hit(digits) }}>
            <input autoFocus inputMode="numeric" value={digits} onChange={(e) => setDigits(e.target.value.replace(/\D/g, '').slice(0, 14))} placeholder="Number under the barcode"
              className="h-12 min-w-0 flex-1 rounded-full bg-white px-4 text-[16px] font-bold tracking-wider text-black outline-none" data-testid="barcode-digits" />
            <button type="submit" disabled={!valid(digits)} className="press h-12 rounded-full bg-brand-600 px-5 font-extrabold disabled:opacity-50">Find</button>
          </form>
        ) : <p className="text-center text-[13px] text-white/75">Hold the barcode inside the box. It reads by itself.</p>}
        <div className="flex justify-center gap-2">
          <button type="button" onClick={() => setTyping((t) => !t)} className="press flex items-center gap-2 rounded-full bg-white/15 px-4 py-2.5 text-[13px] font-bold backdrop-blur"><Keyboard className="h-4 w-4" /> {typing ? 'Use the camera' : 'Type the number'}</button>
          <button type="button" onClick={() => gal.current?.click()} className="press flex items-center gap-2 rounded-full bg-white/15 px-4 py-2.5 text-[13px] font-bold backdrop-blur">{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ImagePlus className="h-4 w-4" />} From a photo</button>
        </div>
        <input ref={gal} type="file" accept="image/*" className="hidden" onChange={(e) => { fromPhoto(e.target.files?.[0]); e.target.value = '' }} />
      </div>
    </div>,
    document.body,
  )
}
