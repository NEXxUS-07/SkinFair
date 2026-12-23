import { useEffect, useRef, useState } from 'react'
import { useT } from '../i18n'
import { Lock, WifiOff } from 'lucide-react'
import { desktop, isDesktop } from '../utils/desktop'
import { LogoMark } from './Logo'

/** Clinic / kiosk mode (desktop app): after N idle minutes the screen locks until the PIN is entered. */
export function IdleLock() {
  const t = useT()
  const [cfg, setCfg] = useState(null)
  const [locked, setLocked] = useState(false)
  const [pin, setPin] = useState('')
  const [error, setError] = useState('')
  const last = useRef(Date.now())

  useEffect(() => { if (isDesktop) desktop.getSettings().then((s) => setCfg(s.kiosk)).catch(() => {}) }, [])
  useEffect(() => {
    const mins = cfg?.idleLockMinutes
    if (!mins || !cfg?.hasPin) return undefined
    const bump = () => { last.current = Date.now() }
    const evs = ['mousemove', 'mousedown', 'keydown', 'touchstart', 'wheel']
    evs.forEach((e) => window.addEventListener(e, bump, { passive: true }))
    const t = setInterval(() => { if (Date.now() - last.current > mins * 60000) setLocked(true) }, 5000)
    return () => { evs.forEach((e) => window.removeEventListener(e, bump)); clearInterval(t) }
  }, [cfg])

  if (!locked) return null
  const unlock = async (e) => {
    e.preventDefault()
    if (await desktop.verifyPin(pin)) { setLocked(false); setPin(''); setError(''); last.current = Date.now() }
    else { setError('Wrong PIN'); setPin('') }
  }
  return (
    <div className="fixed inset-0 pt-[var(--sat)] pb-[var(--sab)] z-[100] flex items-center justify-center bg-frame/95 backdrop-blur-xl" role="dialog" aria-modal="true" aria-label="Screen locked">
      <form onSubmit={unlock} className="w-full max-w-xs space-y-5 text-center">
        <LogoMark className="mx-auto h-12 w-12" />
        <div><p className="flex items-center justify-center gap-2 text-xl font-medium text-ink"><Lock className="h-5 w-5" /> {t('Screen locked')}</p>
          <p className="mt-1 text-sm text-muted">{t('Enter the PIN to continue.')}</p></div>
        <input autoFocus type="password" inputMode="numeric" autoComplete="off" aria-label="PIN" value={pin}
          onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 8))} className="input h-12 text-center font-mono text-xl tracking-[.5em]" />
        {error && <p className="text-sm text-red-600">{error}</p>}
        <button type="submit" disabled={pin.length < 4} className="w-full rounded-full bg-brand-600 py-3 text-sm font-medium text-white disabled:opacity-50">{t('Unlock')}</button>
      </form>
    </div>
  )
}

/** Tells the user they are offline: saved pages and data still work, new analyses need the server. */
export function OfflineBanner() {
  const t = useT()
  const [offline, setOffline] = useState(typeof navigator !== 'undefined' && !navigator.onLine)
  useEffect(() => {
    const on = () => setOffline(false); const off = () => setOffline(true)
    window.addEventListener('online', on); window.addEventListener('offline', off)
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off) }
  }, [])
  if (!offline) return null
  return (
    <div role="status" className="no-print sticky top-0 z-[59] flex items-center justify-center gap-2 bg-ink px-4 py-2 text-sm text-surface">
      <WifiOff className="h-4 w-4" /> {t('You are offline. Saved pages and recent results still open; new analyses need a connection.')}
    </div>
  )
}
