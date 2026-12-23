import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Camera, Monitor } from 'lucide-react'
import { remotecamApi } from '../utils/api'
import { liveState, useLiveEvent } from '../utils/live'

const PHONE = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches

/** Phones: "Your computer wants to use this phone's camera" when the desktop starts a phone-camera session. */
export default function RemoteCamPrompt() {
  const nav = useNavigate()
  const [sid, setSid] = useState(null)
  const dismissed = useRef('')
  // the live event can be missed (app in the background, weak signal): also look when the app comes back to the
  // screen, and every 30 s only while the live link is down (no constant asking: battery, heat, internet-link quota)
  const look = () => { if (PHONE && !document.hidden) remotecamApi.active().then((r) => { if (r.id && r.id !== dismissed.current) setSid(r.id) }).catch(() => {}) }
  // the live link just (re)connected: a request sent while it was down is waiting now
  useLiveEvent(['live.reconnected'], () => look())
  useEffect(() => {
    if (!PHONE) return undefined
    look()
    const t = setInterval(() => { if (liveState() !== 'live') look() }, 30000)
    document.addEventListener('visibilitychange', look)
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', look) }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useLiveEvent(['remotecam.request', 'remotecam.ended'], (ev) => {
    if (!PHONE) return
    if (ev.type === 'remotecam.request') { setSid(ev.session); try { navigator.vibrate?.([40, 60, 40]) } catch { /* no vibration */ } }
    else if (ev.session === sid) setSid(null)
  })
  if (!sid) return null
  return (
    <div className="fixed inset-0 z-[85] flex items-end justify-center bg-black/50 p-0 pt-[var(--sat)] backdrop-blur-sm" role="dialog" aria-modal="true" aria-label="Use this phone as the camera">
      <div className="w-full max-w-md animate-pop rounded-t-[32px] bg-surface p-7 pb-[calc(1.75rem+var(--sab,0px))] shadow-pop">
        <span className="flex h-14 w-14 items-center justify-center rounded-3xl bg-accent-soft text-accent"><Monitor className="h-7 w-7" /></span>
        <h2 className="mt-4 text-2xl font-extrabold tracking-tight text-ink">Use this phone as the camera?</h2>
        <p className="mt-1.5 text-[15px] text-ink2">Your computer wants to see this phone's camera live and analyse the photo you take.</p>
        <div className="mt-6 grid grid-cols-2 gap-3">
          <button type="button" onClick={() => { dismissed.current = sid; setSid(null) }} className="h-12 rounded-full bg-subtle font-bold text-ink">Not now</button>
          <button type="button" onClick={() => { const s = sid; dismissed.current = s; setSid(null); nav(`/cam/${s}`) }} className="inline-flex h-12 items-center justify-center gap-2 rounded-full bg-brand-600 font-bold text-white"><Camera className="h-5 w-5" /> Open camera</button>
        </div>
      </div>
    </div>
  )
}
