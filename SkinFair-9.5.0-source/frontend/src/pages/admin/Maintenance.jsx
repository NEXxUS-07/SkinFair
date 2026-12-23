import { useEffect, useState } from 'react'
import { Construction, Loader2, Power } from 'lucide-react'
import { Card, CardHeader, ErrorAlert, Segmented, Skeleton, Switch } from '../../components/ui'
import { MaintenanceScreen } from '../../components/Maintenance'
import { useToast } from '../../context/ToastContext'
import useAsync from '../../hooks/useAsync'
import api, { errorMessage } from '../../utils/api'
import { parseTime } from '../../utils/clock'

const TEMPLATES = [
  ['Quick update', 'We are improving SkinFair', 'The app is closed for a short update. Your analyses and messages are safe. Please check again soon.'],
  ['New version', 'A new version is coming', 'We are installing a new version of SkinFair with better results. It will be back shortly.'],
  ['Server work', 'Server maintenance', 'Our server is being serviced. You cannot analyse photos for a while. For anything urgent, call the clinic.'],
]
const localInput = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16)

/** Admin: close the phone app (or every app) with an animated "under construction" screen. */
export default function Maintenance() {
  const toast = useToast()
  const { data, loading, error, reload } = useAsync(() => api.get('/maintenance').then((r) => r.data), [])
  const [f, setF] = useState(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (data) setF({ scope: data.scope || 'phones', title: data.title || TEMPLATES[0][1], message: data.message || TEMPLATES[0][2],
      until: data.until ? localInput(new Date(data.until)) : '', allow_doctors: !!data.allow_doctors, style: data.style || 'construction' })
  }, [data])
  if (loading && !f) return <Skeleton className="h-96" />
  if (error) return <ErrorAlert message={error} onRetry={reload} />
  if (!f) return null
  const on = !!data?.on
  const save = async (turnOn) => {
    if (turnOn && !window.confirm(f.scope === 'phones' ? 'Close the phone app for everyone except admins?' : 'Close SkinFair (phones and computers) for everyone except admins?')) return
    setBusy(true)
    try {
      const r = await api.put('/admin/maintenance', { on: turnOn, scope: f.scope, title: f.title, message: f.message, style: f.style,
        allow_doctors: f.allow_doctors, until: f.until ? new Date(f.until).toISOString() : null }).then((x) => x.data)
      toast.success(turnOn ? 'App closed for maintenance' : 'App open again', `${r.reached} open app${r.reached === 1 ? '' : 's'} switched right away; others within a minute.`)
      reload()
    } catch (e) { toast.error('Could not change it', errorMessage(e)) } finally { setBusy(false) }
  }
  const input = 'mt-1 w-full rounded-xl border border-line bg-surface px-3 py-2 text-sm text-ink'
  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_380px]" data-testid="maintenance-admin">
      <div className="space-y-4">
        <Card className={`overflow-hidden ${on ? 'ring-2 ring-ember' : ''}`}>
          <div className="flex flex-wrap items-center gap-4 p-5">
            <span className={`flex h-14 w-14 flex-none items-center justify-center rounded-2xl ${on ? 'bg-ember text-white' : 'bg-accent-soft text-accent'}`}><Construction className="h-7 w-7" /></span>
            <div className="min-w-0 flex-1">
              <p className="text-lg font-extrabold text-ink">{on ? (data.scope === 'phones' ? 'The phone app is closed' : 'SkinFair is closed') : 'The app is open'}</p>
              <p className="text-sm text-muted">{on ? `Since ${parseTime(data.started_at).toLocaleString()}. People see the under-construction screen; admins keep working.` : 'Close it while you update the server or the model.'}</p>
            </div>
            <button type="button" disabled={busy} onClick={() => save(!on)} data-testid="maintenance-toggle"
              className={`inline-flex items-center gap-2 rounded-full px-6 py-3 text-sm font-bold text-white shadow-button transition active:scale-95 disabled:opacity-60 ${on ? 'bg-emerald-600' : 'bg-ember'}`}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Power className="h-4 w-4" />}{on ? 'Open the app again' : f.scope === 'phones' ? 'Shut down the phone app' : 'Shut down all apps'}
            </button>
          </div>
        </Card>
        <Card>
          <CardHeader title="What people see" subtitle={on ? 'Changes apply when you press Update' : 'Set it up, then shut down'} />
          <div className="space-y-4 px-5 pb-5">
            <div><p className="text-xs font-semibold text-muted">Close</p><div className="mt-1"><Segmented value={f.scope} onChange={(v) => setF({ ...f, scope: v })} options={[['phones', 'Phone app only'], ['everyone', 'Phones and computers']]} /></div></div>
            <div><p className="text-xs font-semibold text-muted">Animation</p><div className="mt-1"><Segmented value={f.style} onChange={(v) => setF({ ...f, style: v })} options={[['construction', 'Construction'], ['upgrade', 'Upgrade'], ['rocket', 'New launch']]} /></div></div>
            <div className="flex flex-wrap gap-2">{TEMPLATES.map(([n, t, msg]) => <button key={n} type="button" onClick={() => setF({ ...f, title: t, message: msg })} className="rounded-full bg-subtle px-3 py-1.5 text-xs font-semibold text-ink2 ring-1 ring-line hover:ring-accent/50">{n}</button>)}</div>
            <label className="block text-xs font-semibold text-muted">Title<input className={input} maxLength={80} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></label>
            <label className="block text-xs font-semibold text-muted">Message<textarea className={input} rows={3} maxLength={500} value={f.message} onChange={(e) => setF({ ...f, message: e.target.value })} /></label>
            <label className="block text-xs font-semibold text-muted">Back at (optional, shows a countdown)<input type="datetime-local" className={input} value={f.until} onChange={(e) => setF({ ...f, until: e.target.value })} /></label>
            <div className="flex items-center justify-between gap-3 rounded-xl bg-subtle px-3 py-2.5"><span className="text-sm font-semibold text-ink">Let doctors keep using the app</span><Switch checked={f.allow_doctors} onChange={(v) => setF({ ...f, allow_doctors: v })} label="Let doctors keep using the app" /></div>
            {on && <div className="flex justify-end"><button type="button" disabled={busy} onClick={() => save(true)} className="rounded-full bg-ink px-5 py-2.5 text-sm font-bold text-surface disabled:opacity-60">Update the screen</button></div>}
          </div>
        </Card>
      </div>
      <div>
        <p className="mb-2 text-xs font-semibold text-muted">Preview</p>
        <MaintenanceScreen preview m={{ ...f, until: f.until ? new Date(f.until).toISOString() : null }} onRetry={() => {}} />
      </div>
    </div>
  )
}
