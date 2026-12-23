import { useEffect, useState } from 'react'
import { Fingerprint } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import { useT } from '../i18n'
import { biometricEnabled, isNative, onResume, unlockWithBiometric } from '../utils/native'
import { LogoMark } from './Logo'

/** Android app: ask for the fingerprint / face / screen lock when the app opens or comes back (if switched on). */
export default function AppLock() {
  const t = useT()
  const { user } = useAuth()
  const [locked, setLocked] = useState(false)
  const [busy, setBusy] = useState(false)

  const unlock = async () => {
    setBusy(true)
    if (await unlockWithBiometric()) setLocked(false)
    setBusy(false)
  }
  useEffect(() => {
    if (!isNative || !user) return undefined
    let off = () => {}
    let hiddenAt = 0
    const lockIfEnabled = async () => { if (await biometricEnabled()) { setLocked(true); unlock() } }
    lockIfEnabled()
    const onHide = () => { if (document.hidden) hiddenAt = Date.now() }
    document.addEventListener('visibilitychange', onHide)
    onResume(() => { if (Date.now() - hiddenAt > 30000) lockIfEnabled() }).then((f) => { off = f })
    return () => { off(); document.removeEventListener('visibilitychange', onHide) }
  }, [user]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!locked) return null
  return (
    <div className="fixed inset-0 pt-[var(--sat)] pb-[var(--sab)] z-[110] flex flex-col items-center justify-center gap-6 bg-frame px-8 text-center" role="dialog" aria-modal="true" aria-label={t('App locked')}>
      <LogoMark className="h-14 w-14" />
      <div><p className="text-2xl font-extrabold text-ink">{t('SkinFair is locked')}</p><p className="mt-1 text-muted">{t('Unlock with your fingerprint, face or screen lock.')}</p></div>
      <button onClick={unlock} disabled={busy} className="inline-flex items-center gap-2 rounded-full bg-brand-600 px-6 py-3.5 text-base font-bold text-white disabled:opacity-60"><Fingerprint className="h-5 w-5" /> {t('Unlock')}</button>
    </div>
  )
}
