import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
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
  const { pathname, search } = useLocation()
  const nav = useNavigate()
  // the admin sent "update to all" (or the desktop app was updated): show the card at once, live
  useLiveEvent(['app.update'], () => setTick((n) => n + 1))
  const [tick, setTick] = useState(0)
  useEffect(() => { if (isNative && (tick || /[?&]update=1/.test(search))) recheck.current?.(true) }, [tick, search, pathname])
  const recheck = useRef(null)
  useEffect(() => {
    if (!isNative) return undefined
    const check = async (force = false) => {
      try {
        const server = getServer()
        if (!server) return
        const [{ App }, res] = await Promise.all([import('@capacitor/app'), fetch(`${server}/api/app/version`, { cache: 'no-store', headers: { 'ngrok-skip-browser-warning': '1' } })])
        const v = await res.json()
        const mine = (await App.getInfo()).version
        let dismissed = ''
        try { dismissed = localStorage.getItem(KEY) || '' } catch { /* ignore */ }
        if (v.available && v.version && cmpVersion(v.version, mine) > 0 && (force || dismissed !== v.version)) setOffer({ ...v, url: `${server}${v.url}`, mine })
      } catch { /* offline: try again later */ }
    }
    // opened from the "SkinFair X is ready" alert: show the card even if "Later" was tapped before
    recheck.current = check
    check(/[?&]update=1/.test(window.location.search))
    let off
    onResume(() => check()).then((f) => { off = f })
    return () => off?.()
  }, [])
  if (!offer || pathname === '/update') return null
  const later = () => { try { localStorage.setItem(KEY, offer.version) } catch { /* ignore */ } setOffer(null) }
  // 10.2: the update page downloads one file inside the app and opens the installer (older apps: the browser)
  const download = () => { setOffer(null); nav('/update') }
  const mb = offer.size ? `${Math.round(offer.size / 1048576)} MB` : ''
  // a release signed with a new key cannot install over an older app: say so before the download
  const reinstall = offer.reinstall_below && cmpVersion(offer.mine, offer.reinstall_below) < 0
  return (
    <div role="dialog" aria-label="Update available" data-testid="update-prompt"
      className="no-print fixed inset-x-3 bottom-[calc(96px+var(--sab,0px))] z-[70] mx-auto max-w-md animate-pop overflow-hidden rounded-[26px] bg-[#111] p-4 text-white shadow-[0_24px_50px_-20px_rgba(0,0,0,.8)]">
      <div className="pointer-events-none absolute -right-12 -top-16 h-44 w-44 rounded-full bg-ember/30 blur-3xl" />
      <div className="relative flex items-start gap-3">
        <span className="flex h-11 w-11 flex-none items-center justify-center rounded-2xl bg-ember"><Download className="h-5 w-5" /></span>
        <div className="min-w-0 flex-1">
          <p className="text-[11px] font-bold uppercase tracking-[.16em] text-white/55">Update available</p>
          <p className="text-[19px] font-extrabold leading-tight">SkinFair {offer.version}</p>
          <p className="mt-0.5 text-[12px] text-white/60">You have {offer.mine}{mb ? ` · ${mb}` : ''} · your data stays</p>
        </div>
        <button type="button" onClick={later} className="rounded-full p-1.5 text-white/60 hover:bg-white/10" aria-label="Later"><X className="h-4 w-4" /></button>
      </div>
      {reinstall && (
        <p className="relative mt-3 rounded-2xl bg-ember/15 px-3 py-2.5 text-[12.5px] leading-snug text-white/85 ring-1 ring-ember/30" data-testid="reinstall-note">
          <b className="text-white">Reinstall once:</b> this version is signed with a new key. After the download, uninstall the old SkinFair (long-press its icon, then Uninstall), then open the downloaded file. Your account and analyses stay on the server; sign in again.
        </p>
      )}
      <button type="button" onClick={download} className="relative mt-3 flex h-12 w-full items-center justify-center gap-2 rounded-full bg-white text-[15px] font-extrabold text-black active:scale-[.98]">
        <Download className="h-4 w-4" /> Update now
      </button>
    </div>
  )
}
