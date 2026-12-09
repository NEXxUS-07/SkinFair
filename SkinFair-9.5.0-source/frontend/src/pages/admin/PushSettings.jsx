import { useRef, useState } from 'react'
import { BellRing, CheckCircle2, Loader2, Send, Smartphone, Trash2, Upload } from 'lucide-react'
import { Badge, Button, Card, CardHeader, ErrorAlert, Skeleton } from '../../components/ui'
import { useToast } from '../../context/ToastContext'
import useAsync from '../../hooks/useAsync'
import { adminApi, errorMessage } from '../../utils/api'

const STEPS = [
  ['Create a free Firebase project', 'console.firebase.google.com → Add project (Google Analytics is not needed).'],
  ['Add an Android app', 'Package name ai.skinfair.app → download google-services.json. It must be built into the phone app: put it in frontend/android/app/ (or the GOOGLE_SERVICES_JSON secret for GitHub builds) and rebuild the APK.'],
  ['Create a service-account key', 'Project settings → Service accounts → Generate new private key. Upload that JSON file here; it is stored encrypted.'],
  ['On each phone', 'Open the SkinFair app, sign in and allow notifications. Then press "Send test" below.'],
]

export default function PushSettings() {
  const toast = useToast()
  const { data, error, loading, reload } = useAsync(() => adminApi.push(), [])
  const [busy, setBusy] = useState('')
  const file = useRef(null)
  const upload = async (f) => {
    if (!f) return
    setBusy('save')
    try { await adminApi.setPush(await f.text()); toast.success('Firebase key saved'); reload() } catch (e) { toast.error('Not saved', errorMessage(e)) } finally { setBusy('') }
  }
  const test = async () => {
    setBusy('test')
    try { const r = await adminApi.testPush(); (r.sent ? toast.success : toast.info)(r.sent ? 'Test sent' : 'Nothing sent', r.message) } catch (e) { toast.error('Test failed', errorMessage(e)) } finally { setBusy('') }
  }
  if (error) return <ErrorAlert message={error} onRetry={reload} />
  if (loading || !data) return <Skeleton className="h-80" />
  return (
    <div className="space-y-6">
      <Card>
        <CardHeader icon={BellRing} title="Push notifications" subtitle="Notifications on phones even when the app is closed: doctor review ready, case assigned, a spot changed, follow-up reminders."
          action={<Badge tone={data.configured ? 'green' : 'neutral'}>{data.configured ? 'Set up' : 'Not set up'}</Badge>} />
        <div className="space-y-4 p-5">
          {data.configured ? (
            <div className="flex flex-wrap items-center gap-3 rounded-2xl bg-emerald-50 p-4 text-sm text-emerald-900 ring-1 ring-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-100 dark:ring-emerald-500/20">
              <CheckCircle2 className="h-5 w-5" /><span className="flex-1">Firebase project <b>{data.project_id}</b> · {data.devices} phone(s) registered</span>
              <Button size="sm" onClick={test} disabled={busy === 'test'}>{busy === 'test' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Send test to my phones</Button>
              <Button size="sm" variant="ghost" onClick={async () => { await adminApi.clearPush(); reload() }}><Trash2 className="h-4 w-4" /> Remove</Button>
            </div>
          ) : <p className="text-sm text-ink2">Without set-up, the app still shows notifications while it is open (live updates); push adds them when it is closed.</p>}
          <ol className="space-y-3">
            {STEPS.map(([t, d], i) => (
              <li key={t} className="flex gap-3"><span className="flex h-7 w-7 flex-none items-center justify-center rounded-full bg-accent-soft text-sm font-bold text-accent">{i + 1}</span>
                <span className="text-sm"><b className="text-ink">{t}</b><br /><span className="text-ink2">{d}</span></span></li>
            ))}
          </ol>
          <input ref={file} type="file" accept="application/json,.json" className="hidden" onChange={(e) => { upload(e.target.files?.[0]); e.target.value = '' }} />
          <Button onClick={() => file.current?.click()} disabled={busy === 'save'}>{busy === 'save' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />} {data.configured ? 'Replace the service-account key' : 'Upload the service-account key (.json)'}</Button>
          <p className="flex items-center gap-2 text-xs text-muted"><Smartphone className="h-3.5 w-3.5" /> The key never leaves this server; only short-lived access tokens are sent to Google.</p>
        </div>
      </Card>
    </div>
  )
}
