import { useEffect, useRef, useState } from 'react'
import { MapPin, Monitor } from 'lucide-react'
import { careApi } from '../utils/api'
import { useLiveEvent } from '../utils/live'
import { useToast } from '../context/ToastContext'

const PHONE = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches
const SHARE_MIN = 30

/** Phones: when the computer asks, share this phone's live GPS position with it for 30 minutes (until stopped). */
export default function LocationSharePrompt() {
  const toast = useToast()
  const [ask, setAsk] = useState(false)
  const [sharing, setSharing] = useState(false)
  const watch = useRef(null)
  const timer = useRef(null)

  const stop = (tell = true) => {
    if (watch.current != null) navigator.geolocation?.clearWatch(watch.current)
    watch.current = null
    clearTimeout(timer.current)
    setSharing(false)
    if (tell) careApi.stopSharing().catch(() => {})
  }
  useEffect(() => () => stop(false), []) // eslint-disable-line react-hooks/exhaustive-deps

  useLiveEvent(['location.request', 'location.stopped'], (ev) => {
    if (!PHONE || !navigator.geolocation) return
    if (ev.type === 'location.request') { if (!sharing) { setAsk(true); try { navigator.vibrate?.([40, 60, 40]) } catch { /* none */ } } }
    else if (sharing) stop(false)
  })

  const start = () => {
    setAsk(false)
    let first = true
    watch.current = navigator.geolocation.watchPosition(
      (p) => {
        careApi.shareLocation(p.coords.latitude, p.coords.longitude, Math.round(p.coords.accuracy)).catch(() => {})
        if (first) { first = false; toast.success('Sharing your location', `Your computer sees it for ${SHARE_MIN} minutes.`) }
      },
      (e) => { stop(); toast.error('Location unavailable', e.code === 1 ? 'Allow location for SkinFair in the phone settings.' : 'Turn on location (GPS) and try again.') },
      { enableHighAccuracy: true, maximumAge: 10000, timeout: 30000 },
    )
    setSharing(true)
    timer.current = setTimeout(() => stop(), SHARE_MIN * 60000)
  }

  if (sharing) {
    return (
      <button type="button" onClick={() => stop()} className="fixed left-1/2 top-[calc(0.5rem+var(--sat,0px))] z-[84] inline-flex -translate-x-1/2 items-center gap-2 rounded-full bg-brand-600 px-4 py-2 text-xs font-bold text-white shadow-pop">
        <MapPin className="h-3.5 w-3.5 animate-pulse" /> Sharing location with your computer · tap to stop
      </button>
    )
  }
  if (!ask) return null
  return (
    <div className="fixed inset-0 z-[85] flex items-end justify-center bg-black/50 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label="Share your location with your computer">
      <div className="w-full max-w-md animate-pop rounded-t-[32px] bg-surface p-7 pb-[calc(1.75rem+var(--sab,0px))] shadow-pop">
        <span className="flex h-14 w-14 items-center justify-center rounded-3xl bg-accent-soft text-accent"><Monitor className="h-7 w-7" /></span>
        <h2 className="mt-4 text-2xl font-extrabold tracking-tight text-ink">Share your location with your computer?</h2>
        <p className="mt-1.5 text-[15px] text-ink2">Your computer has no GPS. It can use this phone's live position for {SHARE_MIN} minutes to find doctors and clinics near you. Only your own signed-in screens see it, and it is never stored.</p>
        <div className="mt-6 grid grid-cols-2 gap-3">
          <button type="button" onClick={() => setAsk(false)} className="h-12 rounded-full bg-subtle font-bold text-ink">Not now</button>
          <button type="button" onClick={start} className="inline-flex h-12 items-center justify-center gap-2 rounded-full bg-brand-600 font-bold text-white"><MapPin className="h-5 w-5" /> Share</button>
        </div>
      </div>
    </div>
  )
}
