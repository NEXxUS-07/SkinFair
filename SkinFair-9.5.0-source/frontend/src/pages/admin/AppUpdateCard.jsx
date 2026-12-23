import { useEffect, useState } from 'react'
import { Send, Smartphone } from 'lucide-react'
import { Button } from '../../components/ui'
import { useToast } from '../../context/ToastContext'
import api, { errorMessage } from '../../utils/api'
import { parseTime } from '../../utils/clock'

/** Admin: the phone app version this computer offers, and one click to tell every user to update. */
export default function AppUpdateCard() {
  const toast = useToast()
  const [s, setS] = useState(null)
  const [busy, setBusy] = useState(false)
  const load = () => api.get('/admin/app-update').then((r) => setS(r.data)).catch(() => setS(null))
  useEffect(() => { load() }, [])
  if (!s) return null
  const send = async () => {
    if (!window.confirm(`Tell every user that SkinFair ${s.version} is ready? Each phone shows the update with a Download button.`)) return
    setBusy(true)
    try { const r = (await api.post('/admin/app-update/announce')).data; toast.success('Update sent', `${r.sent_to} users were told about SkinFair ${r.version}.`); load() }
    catch (e) { toast.error('Not sent', errorMessage(e)) } finally { setBusy(false) }
  }
  return (
    <div className="flex min-w-[260px] flex-1 items-center gap-3" data-testid="app-update-card">
      <span className="flex h-11 w-11 flex-none items-center justify-center rounded-2xl bg-ember/10 text-ember"><Smartphone className="h-5 w-5" /></span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-bold text-ink">Phone app {s.available ? s.version : '—'}</p>
        <p className="text-xs text-muted">{!s.available ? 'No phone app is included here.' : s.announced === s.version && s.announced_at
          ? `All users were told on ${parseTime(s.announced_at).toLocaleString()} (${s.sent_to}). Sent by itself when the desktop app is updated.`
          : 'Sent to everyone by itself when the desktop app is updated, or now in one click.'}</p>
      </div>
      {s.available && <Button size="sm" onClick={send} disabled={busy} data-testid="app-update-send"><Send className="h-4 w-4" /> Send update to all</Button>}
    </div>
  )
}
