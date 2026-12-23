import { useEffect, useRef, useState } from 'react'
import { Loader2, Power, Undo2 } from 'lucide-react'
import { useToast } from '../context/ToastContext'
import { useLiveEvent } from '../utils/live'
import api, { errorMessage } from '../utils/api'

const MSG = { title: 'We are improving SkinFair', message: 'The app is closed for a short update. Your analyses and messages are safe. Please check again soon.' }

/** 10.3 dashboard: one click closes every SkinFair app (phones and computers)
 *  for everyone except admins, with 3 seconds to undo; one more click opens it again. The full options stay in Admin > Shut down / maintenance. */
export default function ShutdownButton({ className = '' }) {
  const toast = useToast()
  const [m, setM] = useState(null)       // the saved maintenance settings (kept when switching)
  const on = m ? !!m.on : null
  const [count, setCount] = useState(0)
  const [busy, setBusy] = useState(false)
  const timer = useRef(null)
  const due = useRef(false)
  const load = () => api.get('/maintenance').then((r) => setM(r.data)).catch(() => {})

  const apply = async (turnOn) => {
    setBusy(true)
    try {
      const cur = m || {}
      const r = await api.put('/admin/maintenance', { on: turnOn, scope: turnOn ? 'everyone' : cur.scope || 'everyone', style: cur.style || 'construction',
        allow_doctors: !!cur.allow_doctors, until: cur.until || null, title: cur.title || MSG.title, message: cur.message || MSG.message }).then((x) => x.data)
      setM((x) => ({ ...(x || {}), on: turnOn }))
      toast.success(turnOn ? 'SkinFair is shut down' : 'SkinFair is open again', `${r.reached ?? 0} open app${r.reached === 1 ? '' : 's'} switched right away; others within a minute.`)
    } catch (e) { toast.error('Could not change it', errorMessage(e)) } finally { setBusy(false) }
  }
  const applyRef = useRef(apply)
  applyRef.current = apply
  useEffect(() => {
    load()
    // leaving the page during the 3-second undo still shuts down (it was clicked)
    return () => { clearInterval(timer.current); if (due.current) { due.current = false; applyRef.current(true) } }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useLiveEvent(['maintenance'], load)
  useEffect(() => {
    if (count !== 0 || !due.current) return
    due.current = false
    apply(true)
  }, [count]) // eslint-disable-line react-hooks/exhaustive-deps

  const click = () => {
    if (busy) return
    if (count) { clearInterval(timer.current); due.current = false; setCount(0); return }          // undo
    if (on) { apply(false); return }
    due.current = true
    setCount(3)
    timer.current = setInterval(() => setCount((c) => {
      if (c <= 1) { clearInterval(timer.current); return 0 }
      return c - 1
    }), 1000)
  }
  if (on === null) return null
  return (
    <button type="button" onClick={click} disabled={busy} data-testid="shutdown-button" aria-label={count ? 'Undo shut down' : on ? 'Open SkinFair again' : 'Shut down SkinFair'} aria-live="polite"
      title={on ? 'Open SkinFair again for everyone' : 'Shut down SkinFair for everyone except admins'}
      className={`press inline-flex h-9 min-w-9 flex-none items-center justify-center gap-1.5 rounded-full px-3.5 xl:px-2.5 min-[1700px]:px-3.5 text-[12.5px] font-extrabold text-white shadow-sm transition disabled:opacity-60 ${count ? 'bg-amber-600' : on ? 'bg-emerald-700' : 'bg-red-600'} ${className}`}>
      {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : count ? <Undo2 className="h-4 w-4" /> : <Power className="h-4 w-4" />}
      <span className={count ? '' : 'xl:sr-only min-[1700px]:not-sr-only'}>{count ? `Undo (${count})` : on ? 'Open again' : 'Shut down'}</span>
    </button>
  )
}
