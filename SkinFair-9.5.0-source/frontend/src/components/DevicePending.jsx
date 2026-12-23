import { useCallback, useEffect, useState } from 'react'
import { LogOut, ShieldCheck, Smartphone } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import api from '../utils/api'
import { useLiveEvent } from '../utils/live'
import { isNative } from '../utils/native'
import { playTone } from '../utils/sound'

/** Phone app: a new phone waits until an administrator of the clinic approves it. Carries on by itself when approved. */
export default function DevicePending() {
  const { user, logout } = useAuth()
  const [waiting, setWaiting] = useState(false)
  const [code, setCode] = useState('')
  const check = useCallback(() => api.get('/auth/device-status').then((r) => {
    const pending = r.data.status === 'pending'
    if (r.data.pair_code) setCode(r.data.pair_code)
    setWaiting((was) => {
      if (was && !pending) { playTone('info'); setTimeout(() => window.location.reload(), 600) }
      return pending
    })
  }).catch(() => {}), [])
  useEffect(() => { if (isNative && user) check() }, [user?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const h = () => setWaiting(true)
    window.addEventListener('skinfair:device-pending', h)
    return () => window.removeEventListener('skinfair:device-pending', h)
  }, [])
  useEffect(() => { if (!waiting) return undefined; check(); const t = setInterval(check, 15000); return () => clearInterval(t) }, [waiting, check])
  useLiveEvent(['device.decision'], () => check())
  if (!waiting || !user) return null
  return (
    <div className="fixed inset-0 pt-[var(--sat)] pb-[var(--sab)] z-[110] flex flex-col items-center justify-center bg-canvas px-8 text-center" role="alertdialog" aria-labelledby="dp-title">
      <span className="relative flex h-32 w-32 items-center justify-center">
        <span className="absolute inset-0 animate-ping rounded-full bg-accent/15" />
        <span className="absolute inset-4 animate-pulse rounded-full bg-accent/15" />
        <span className="relative flex h-20 w-20 items-center justify-center rounded-[28px] bg-accent text-white shadow-glow"><Smartphone className="h-10 w-10" /></span>
      </span>
      <h1 id="dp-title" className="mt-8 text-2xl font-extrabold text-ink">Waiting for your clinic</h1>
      <p className="mt-2 max-w-sm text-[15px] text-muted">Hi {user.full_name?.split(' ')[0]}. For your privacy, the clinic approves each new phone once. Your administrator has been notified.</p>
      {code && (
        <div className="mt-6 rounded-3xl bg-surface px-6 py-4 shadow-card ring-1 ring-line">
          <p className="text-xs font-bold uppercase tracking-wider text-muted">Pairing code</p>
          <p className="mt-1 font-mono text-4xl font-extrabold tracking-[.25em] text-ink" aria-label={`Pairing code ${code.split('').join(' ')}`}>{code.slice(0, 3)} {code.slice(3)}</p>
          <p className="mt-1 text-xs text-muted">At the clinic, show this to the admin: they type it in Phones &amp; connections.</p>
        </div>
      )}
      <p className="mt-4 inline-flex items-center gap-2 rounded-full bg-subtle px-4 py-2 text-sm font-semibold text-ink"><span className="h-2 w-2 animate-pulse rounded-full bg-amber-500" /> Waiting for approval…</p>
      <p className="mt-3 flex items-center gap-1.5 text-xs text-muted"><ShieldCheck className="h-3.5 w-3.5" /> This screen opens the app by itself as soon as you are approved.</p>
      <button type="button" onClick={logout} className="mt-10 inline-flex items-center gap-2 text-sm font-semibold text-muted hover:text-ink"><LogOut className="h-4 w-4" /> Sign out</button>
    </div>
  )
}
