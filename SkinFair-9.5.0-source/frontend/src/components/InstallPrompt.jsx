import { useEffect, useState } from 'react'
import { Download, RefreshCw, Share, WifiOff, X } from 'lucide-react'
import { useRegisterSW } from 'virtual:pwa-register/react'
import { LogoMark } from './Logo'

const KEY = 'skinfair_install_dismissed'
const isStandalone = () => window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true
const isDesktopApp = () => /SkinFairDesktop|Electron/.test(navigator.userAgent)
const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
const dismissedRecently = () => { try { return Date.now() - Number(localStorage.getItem(KEY) || 0) < 14 * 864e5 } catch { return false } }

/** Install banner (Android/desktop Chrome/Edge: native prompt; iOS Safari: Add-to-Home-Screen hint),
 *  "new version" toast from the service worker, and an offline indicator. */
export default function InstallPrompt() {
  const [deferred, setDeferred] = useState(null)
  const [show, setShow] = useState(false)
  const [online, setOnline] = useState(navigator.onLine)
  const { needRefresh: [needRefresh, setNeedRefresh], updateServiceWorker } = useRegisterSW({
    onRegisteredSW(_url, reg) { reg && setInterval(() => reg.update(), 60 * 60 * 1000) },
  })

  useEffect(() => {
    if (isStandalone() || isDesktopApp() || dismissedRecently()) return undefined
    const onPrompt = (e) => { e.preventDefault(); setDeferred(e); setShow(true) }
    window.addEventListener('beforeinstallprompt', onPrompt)
    let t
    if (isIOS()) t = setTimeout(() => setShow(true), 4000)
    return () => { window.removeEventListener('beforeinstallprompt', onPrompt); clearTimeout(t) }
  }, [])
  useEffect(() => {
    const on = () => setOnline(true)
    const off = () => setOnline(false)
    window.addEventListener('online', on)
    window.addEventListener('offline', off)
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off) }
  }, [])

  const dismiss = () => { setShow(false); try { localStorage.setItem(KEY, String(Date.now())) } catch { /* ignore */ } }
  const install = async () => {
    if (!deferred) return
    deferred.prompt()
    await deferred.userChoice.catch(() => null)
    setDeferred(null)
    setShow(false)
  }

  return (
    <div className="no-print pointer-events-none fixed inset-x-0 bottom-4 z-[60] flex flex-col items-center gap-2 px-4">
      {!online && (
        <div role="status" className="pointer-events-auto flex items-center gap-2 rounded-full bg-ink px-4 py-2 text-sm text-surface shadow-pop">
          <WifiOff className="h-4 w-4" /> You are offline. Saved pages still work; analyses need a connection.
        </div>
      )}
      {needRefresh && (
        <div role="status" className="pointer-events-auto flex items-center gap-3 rounded-full bg-surface py-2 pl-4 pr-2 text-sm text-ink shadow-pop ring-1 ring-line">
          A new version of SkinFair is available.
          <button onClick={() => updateServiceWorker(true)} className="inline-flex items-center gap-1.5 rounded-full bg-brand-600 px-3 py-1.5 font-medium text-white hover:bg-brand-700">
            <RefreshCw className="h-4 w-4" /> Reload
          </button>
          <button onClick={() => setNeedRefresh(false)} aria-label="Dismiss update" className="rounded-full p-1.5 text-muted hover:bg-subtle"><X className="h-4 w-4" /></button>
        </div>
      )}
      {show && (
        <div role="dialog" aria-label="Install SkinFair" className="pointer-events-auto flex w-full max-w-md animate-pop items-center gap-3 rounded-3xl bg-surface p-3 pr-2 shadow-pop ring-1 ring-line">
          <div className="flex h-12 w-12 flex-none items-center justify-center rounded-2xl bg-subtle"><LogoMark className="h-8 w-8" /></div>
          <div className="min-w-0 flex-1 text-sm">
            <p className="font-semibold text-ink">Install SkinFair</p>
            {deferred ? <p className="text-muted">Add it to your home screen or desktop and use it like an app.</p>
              : <p className="text-muted">Tap <Share className="inline h-4 w-4 align-text-bottom" aria-label="Share" /> then <b>Add to Home Screen</b>.</p>}
          </div>
          {deferred && <button onClick={install} className="inline-flex items-center gap-1.5 rounded-full bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700"><Download className="h-4 w-4" /> Install</button>}
          <button onClick={dismiss} aria-label="Dismiss install prompt" className="rounded-full p-2 text-muted hover:bg-subtle"><X className="h-4 w-4" /></button>
        </div>
      )}
    </div>
  )
}
