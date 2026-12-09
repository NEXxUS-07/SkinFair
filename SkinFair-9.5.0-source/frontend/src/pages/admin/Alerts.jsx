import { useEffect, useState } from 'react'
import { BellRing, Info, Loader2, Save, Send } from 'lucide-react'
import { Button, Card, CardHeader, ErrorAlert, Skeleton, Switch } from '../../components/ui'
import { useToast } from '../../context/ToastContext'
import useAsync from '../../hooks/useAsync'
import { adminApi, errorMessage } from '../../utils/api'

const ITEMS = [
  ['new_user', 'New account created', 'Someone signs up, or an admin adds a user.'],
  ['account_locked', 'Account locked', 'Too many wrong passwords (at most one e-mail per account every 10 minutes).'],
  ['user_deleted', 'Account deleted', 'An admin deletes a user.'],
  ['sign_in', 'Every sign-in', 'Each time anyone signs in (you are not e-mailed about your own).'],
  ['sign_out', 'Every sign-out', 'Each time anyone signs out.'],
  ['failed_sign_in', 'Failed sign-ins', 'Wrong password or code (at most one e-mail per account every 5 minutes).'],
]

export default function Alerts() {
  const toast = useToast()
  const { data, loading, error, reload } = useAsync(() => adminApi.alerts(), [])
  const [f, setF] = useState(null)
  const [to, setTo] = useState('')
  const [busy, setBusy] = useState('')
  useEffect(() => { if (data) { setF(data.settings); setTo((data.settings.recipients || []).join(', ')) } }, [data])
  if (loading && !f) return <Skeleton className="h-96" />
  if (error) return <ErrorAlert message={error} onRetry={reload} />
  if (!f) return null
  const save = async () => {
    setBusy('save')
    try { await adminApi.saveAlerts({ ...f, recipients: to.split(/[\s,;]+/).filter(Boolean) }); toast.success('Alert settings saved'); reload() } catch (e) { toast.error('Could not save', errorMessage(e)) } finally { setBusy('') }
  }
  const test = async () => {
    setBusy('test')
    try { const r = await adminApi.testAlert(); toast.success('Test alert sent', r.sent_to.join(', ')) } catch (e) { toast.error('Could not send', errorMessage(e)) } finally { setBusy('') }
  }
  return (
    <Card>
      <CardHeader icon={BellRing} title="E-mail alerts" subtitle="Get an e-mail when something happens to accounts" />
      <div className="space-y-6 p-5">
        {!data.mail_configured && <p className="flex gap-2 rounded-2xl bg-amber-50 p-3 text-sm text-amber-800 dark:bg-amber-500/10 dark:text-amber-200"><Info className="mt-0.5 h-4 w-4 flex-none" />Mail is not set up yet, so alerts stay in the local outbox. Set it up under Mail first.</p>}
        <label className="block"><span className="label">Send alerts to</span>
          <input className="input" placeholder={data.effective_recipients.join(', ') || 'you@example.com'} value={to} onChange={(e) => setTo(e.target.value)} />
          <span className="mt-1 block text-xs text-muted">Leave empty to use every super admin&apos;s address. Now: <b>{data.effective_recipients.join(', ') || 'nobody'}</b></span></label>
        <div className="divide-y divide-line rounded-2xl ring-1 ring-line">
          {ITEMS.map(([k, l, t]) => (
            <div key={k} className="flex items-center justify-between gap-4 px-4 py-3"><div><p className="text-sm font-semibold text-ink">{l}</p><p className="text-xs text-muted">{t}</p></div><Switch checked={!!f[k]} label={l} onChange={(v) => setF({ ...f, [k]: v })} /></div>
          ))}
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" onClick={test} disabled={busy === 'test'}>{busy === 'test' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Send a test alert</Button>
          <Button onClick={save} disabled={busy === 'save'}>{busy === 'save' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save</Button>
        </div>
      </div>
    </Card>
  )
}
