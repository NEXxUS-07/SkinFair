import { useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { useLiveEvent } from '../utils/live'
import { Download, X } from 'lucide-react'
import { getServer, isNative, onResume } from '../utils/native'

const KEY = 'skinfair_update_dismissed'
/** Compares dotted versions: 1 if a > b, -1 if a < b, 0 if equal. */
export function cmpVersion(a = '0', b = '0') {
  const pa = String(a).split('.').map((n) => parseInt(n, 10) || 0)
  const pb = String(b).split('.').map((n) => parseInt(n, 10) || 0)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0) ? 1 : -1
  }
  return 0
}

/** Phone app: "Update available" when the connected SkinFair server offers a newer Android app. */
export default function UpdateBanner() {
  const [offer, setOffer] = useState(null)
  const [requestedUrl, setRequestedUrl] = useState(null)
  const { pathname, search } = useLocation()
  // the admin sent "update to all" (or the desktop app was updated): show the card at once, live
  useLiveEvent(['app.update'], () => setTick((n) => n + 1))
  const [tick, setTick] = useState(0)
  useEffect(() => { if (isNative && (tick || /[?&]update=1/.test(search))) recheck.current?.(true) }, [tick, search, pathname])
  const recheck = useRef(null)
  useEffect(() => {
    if (!isNative) return undefined
    let active = true
    let latestCheck = 0
    const check = async (force = false) => {
      const request = ++latestCheck
      try {
        const server = getServer()
        if (!server) { setOffer(null); return }
        const [{ App }, res] = await Promise.all([import('@capacitor/app'), fetch(`${server}/api/app/version`, { cache: 'no-store', headers: { 'ngrok-skip-browser-warning': '1' } })])
        if (!res.ok) return
        const v = await res.json()
        const mine = (await App.getInfo()).version
        if (!active || request !== latestCheck || server !== getServer()) return
        let dismissed = ''
        try { dismissed = localStorage.getItem(KEY) || '' } catch { /* ignore */ }
        if (!v.available || !v.version || typeof v.url !== 'string' || !v.url.startsWith('/') ||
            cmpVersion(v.version, mine) <= 0 || (!force && dismissed === v.version)) {
          setOffer(null)
          return
        }
        const url = new URL(v.url, server)
        if (url.origin !== new URL(server).origin) { setOffer(null); return }
        setOffer({ ...v, url: url.href, mine })
      } catch { /* offline: try again later */ }
    }
    // opened from the "SkinFair X is ready" alert: show the card even if "Later" was tapped before
    recheck.current = check
    check(/[?&]update=1/.test(window.location.search))
    let off
    onResume(() => check()).then((remove) => {
      if (active) off = remove
      else remove?.()
    })
    return () => {
      active = false
      recheck.current = null
      off?.()
    }
  }, [])
  if (!offer) return null
  const later = () => { try { localStorage.setItem(KEY, offer.version) } catch { /* ignore */ } setOffer(null); setRequestedUrl(null) }
  const requested = requestedUrl === offer.url + offer.version
  const mb = offer.size ? `${Math.round(offer.size / 1048576)} MB` : ''
  return (
    <div role="dialog" aria-label="Update available" data-testid="update-prompt"
      className="no-print fixed inset-x-3 bottom-[calc(96px+var(--sab,0px))] z-[70] mx-auto max-w-md animate-pop overflow-hidden rounded-[26px] bg-[#111] p-4 text-white shadow-[0_24px_50px_-20px_rgba(0,0,0,.8)]">
      <div className="pointer-events-none absolute -right-12 -top-16 h-44 w-44 rounded-full bg-[#FF4F1A]/30 blur-3xl" />
      <div className="relative flex items-start gap-3">
        <span className="flex h-11 w-11 flex-none items-center justify-center rounded-2xl bg-[#FF4F1A]"><Download className="h-5 w-5" /></span>
        <div className="min-w-0 flex-1">
          <p className="text-[11px] font-bold uppercase tracking-[.16em] text-white/55">Update available</p>
          <p className="text-[19px] font-extrabold leading-tight">SkinFair {offer.version}</p>
          <p className="mt-0.5 text-[12px] text-white/60">Installed {offer.mine}{mb ? ` · ${mb}` : ''}</p>
        </div>
        <button type="button" onClick={later} className="rounded-full p-1.5 text-white/60 hover:bg-white/10" aria-label="Later"><X className="h-4 w-4" /></button>
      </div>
      {requested && <p role="status" className="relative mt-3 text-[12px] text-white/75">
        Check your browser’s downloads. If the download stopped, tap Retry download.
      </p>}
      <a href={offer.url} target="_blank" rel="noopener noreferrer" onClick={() => setRequestedUrl(offer.url + offer.version)} className="relative mt-3 flex h-12 w-full items-center justify-center gap-2 rounded-full bg-white text-[15px] font-extrabold text-black active:scale-[.98]">
        <Download className="h-4 w-4" /> {requested ? 'Retry download' : 'Download APK'}
      </a>
    </div>
  )
}
