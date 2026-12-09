import { useEffect, useState } from 'react'
import { CheckCircle2, Info, Loader2, Mail, Save, Send, XCircle } from 'lucide-react'
import { Badge, Button, Card, CardHeader, ErrorAlert, Skeleton } from '../../components/ui'
import { useAuth } from '../../context/AuthContext'
import { useToast } from '../../context/ToastContext'
import useAsync from '../../hooks/useAsync'
import GoogleConnect from './GoogleConnect'
import { adminApi, errorMessage } from '../../utils/api'

const HELP = {
  gmail: 'Gmail: turn on 2-Step Verification for the Google account, then create an App password (Google Account → Security → App passwords) and paste the 16-letter password here. The normal Gmail password does not work.',
  brevo: 'Brevo: SMTP & API → SMTP tab. The login is shown there; create an SMTP key and use it as the password. Verify your sender address first.',
  resend: 'Resend: user name is "resend", the password is an API key. The From address must use a domain you verified in Resend.',
}

function MailStatus({ data }) {
  const [chk, setChk] = useState(null)
  const [busy, setBusy] = useState(false)
  const check = async () => { setBusy(true); try { setChk(await adminApi.checkMail()) } catch (e) { setChk({ ok: false, message: errorMessage(e) }) } finally { setBusy(false) } }
  useEffect(() => { if (data.configured) check() }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const ok = data.configured && (chk ? chk.ok : data.last?.status !== 'failed')
  return (
    <div className={`flex flex-wrap items-center justify-between gap-3 rounded-3xl p-5 ${!data.configured ? 'bg-amber-50 text-amber-900 dark:bg-amber-500/10 dark:text-amber-100' : ok ? 'bg-emerald-50 text-emerald-900 dark:bg-emerald-500/10 dark:text-emerald-100' : 'bg-red-50 text-red-900 dark:bg-red-500/10 dark:text-red-100'}`} role="status">
      <div className="flex items-start gap-3">
        {!data.configured ? <Info className="mt-0.5 h-6 w-6 flex-none" /> : ok ? <CheckCircle2 className="mt-0.5 h-6 w-6 flex-none" /> : <XCircle className="mt-0.5 h-6 w-6 flex-none" />}
        <div>
          <p className="text-lg font-bold">{!data.configured ? 'E-mail is not set up' : ok ? 'E-mail is working' : 'E-mail is not working'}</p>
          <p className="text-sm opacity-90">{!data.configured ? 'Verification links, password resets, sign-in codes and alerts stay in the local outbox until you set up mail below.'
            : chk ? chk.message : data.last ? `Last e-mail ${data.last.status}: ${data.last.subject}` : 'Checking…'}</p>
        </div>
      </div>
      {data.configured && <Button size="sm" variant="secondary" onClick={check} disabled={busy}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Check now</Button>}
    </div>
  )
}

export default function MailSettings() {
  const { user } = useAuth()
  const toast = useToast()
  const { data, loading, error, reload } = useAsync(() => adminApi.mail(), [])
  const [f, setF] = useState(null)
  const [preset, setPreset] = useState('')
  const [to, setTo] = useState(user?.email || '')
  const [busy, setBusy] = useState('')
  const [result, setResult] = useState(null)
  const [saved, setSaved] = useState(null)

  useEffect(() => {
    if (data) setF({ host: data.settings.host || '', port: data.settings.port || 587, security: data.settings.security || 'starttls', user: data.settings.user || '', from: data.settings.from || '', password: '', clear_password: false })
  }, [data])
  if ((loading && !data) || (!f && !error)) return <Skeleton className="h-96" />
  if (error) return <ErrorAlert message={error} onRetry={reload} />

  const usePreset = (k) => {
    setPreset(k)
    const p = data.presets[k]
    if (p) setF((x) => ({ ...x, host: p.host, port: p.port, security: p.security, user: k === 'resend' ? 'resend' : x.user,
      from: k === 'gmail' && /@/.test(x.user) ? `SkinFair <${x.user}>` : x.from }))
  }
  const save = async (e) => {
    e?.preventDefault(); setBusy('save')
    try {
      const r = await adminApi.saveMail(f)
      setSaved(r)
      if (!f.host) toast.success('Mail settings saved', 'E-mails go to the local outbox')
      else if (r.check?.ok) toast.success('Saved and connected', r.check.message)
      else toast.error('Saved, but sign-in to the mail server failed', r.check?.message)
      reload()
    } catch (err) { toast.error('Could not save', errorMessage(err)) } finally { setBusy('') }
  }
  const test = async () => {
    setBusy('test'); setResult(null)
    try { setResult(await adminApi.testMail({ ...f, to })) } catch (err) { setResult({ ok: false, message: errorMessage(err) }) } finally { setBusy('') }
  }
  const set = (k) => (e) => {
    const v = e.target.type === 'number' ? Number(e.target.value) : e.target.value
    const next = { ...f, [k]: v }
    // keep port and security consistent (587 = STARTTLS, 465 = SSL)
    if (k === 'port' && v === 465) next.security = 'ssl'
    if (k === 'port' && v === 587) next.security = 'starttls'
    if (k === 'security' && v === 'ssl' && f.port === 587) next.port = 465
    if (k === 'security' && v === 'starttls' && f.port === 465) next.port = 587
    // Gmail sends only from the signed-in address
    if (k === 'user' && /@gmail\.com$/i.test(v) && (!f.from || /skinfair\.local|@gmail\.com/i.test(f.from))) next.from = `SkinFair <${v}>`
    setF(next)
  }

  const google = data.settings.auth === 'google' && data.settings.google_connected
  return (
    <div className="space-y-6">
    <MailStatus data={data} />
    <GoogleConnect settings={data.settings} onChange={reload} />
    <p className="px-1 text-sm font-semibold text-muted">{google ? 'Or use a user name and password instead (saving this form switches away from Google sign-in):' : 'Or use an app password, Brevo, Resend or another mail server:'}</p>
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
      <Card>
        <CardHeader icon={Mail} title="Outgoing mail (SMTP)" subtitle="Used for verification links, password resets, sign-in codes and alerts"
          action={<Badge tone={!data.configured ? 'amber' : data.last?.status === 'failed' ? 'red' : 'green'}>{!data.configured ? 'Not set up: local outbox' : data.last?.status === 'failed' ? 'Set up, but last e-mail failed' : 'Sending e-mail'}</Badge>} />
        <form onSubmit={save} className="space-y-5 p-5">
          {saved?.corrected?.length > 0 && <p className="flex gap-2 rounded-2xl bg-accent-soft p-3 text-sm text-accent"><Info className="mt-0.5 h-4 w-4 flex-none" />Fixed automatically: {saved.corrected.join('; ')}.</p>}
          {saved?.check && f.host && <p className={`flex gap-2 rounded-2xl p-3 text-sm ${saved.check.ok ? 'bg-emerald-50 text-emerald-800 dark:bg-emerald-500/10 dark:text-emerald-200' : 'bg-red-50 text-red-800 dark:bg-red-500/10 dark:text-red-200'}`}>{saved.check.ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 flex-none" /> : <XCircle className="mt-0.5 h-4 w-4 flex-none" />}{saved.check.message}</p>}
          {data.last && <p className="text-xs text-muted">Last account e-mail: <b className={data.last.status === 'failed' ? 'text-red-600 dark:text-red-400' : 'text-ink'}>{data.last.status}</b> to {data.last.to} ({data.last.subject}){data.last.error ? ` — ${data.last.error}` : ''}</p>}
          <div>
            <span className="label">Quick setup</span>
            <div className="flex flex-wrap gap-2">
              {Object.entries(data.presets).map(([k, p]) => (
                <button key={k} type="button" onClick={() => usePreset(k)} className={`rounded-full px-3.5 py-1.5 text-sm font-medium ring-1 ${preset === k ? 'bg-accent-soft text-accent ring-brand-500' : 'text-ink2 ring-line hover:bg-subtle'}`}>{p.label || k}</button>
              ))}
            </div>
            {(data.presets[preset]?.help || HELP[preset]) && <p className="mt-3 flex gap-2 rounded-2xl bg-subtle p-3 text-xs text-ink2"><Info className="mt-0.5 h-4 w-4 flex-none text-accent" />{data.presets[preset]?.help || HELP[preset]}</p>}
          </div>
          <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_110px_150px]">
            <label><span className="label">SMTP server</span><input className="input" placeholder="smtp.gmail.com" value={f.host} onChange={set('host')} /></label>
            <label><span className="label">Port</span><input className="input" type="number" min={1} max={65535} value={f.port} onChange={set('port')} /></label>
            <label><span className="label">Security</span><select className="input" value={f.security} onChange={set('security')}><option value="starttls">STARTTLS</option><option value="ssl">SSL/TLS</option><option value="none">None</option></select></label>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <label><span className="label">User name</span><input className="input" autoComplete="off" placeholder="you@gmail.com" value={f.user} onChange={set('user')} /></label>
            <label><span className="label">Password / app password</span>
              <input className="input" type="password" autoComplete="new-password" placeholder={data.settings.has_password ? '•••••••• (saved, leave empty to keep)' : ''} value={f.password} onChange={set('password')} /></label>
          </div>
          {data.settings.has_password && <label className="flex items-center gap-2 text-sm text-ink2"><input type="checkbox" className="h-4 w-4 accent-brand-600" checked={f.clear_password} onChange={(e) => setF({ ...f, clear_password: e.target.checked })} /> Remove the saved password</label>}
          <label className="block"><span className="label">From address</span><input className="input" placeholder="SkinFair <you@gmail.com>" value={f.from} onChange={set('from')} /></label>
          <p className="text-xs text-muted">The password is stored encrypted and is never shown again. Leave the server empty to keep e-mails in the local outbox (Settings → E-mail outbox).</p>
          <div className="flex justify-end"><Button type="submit" disabled={busy === 'save'}>{busy === 'save' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save settings</Button></div>
        </form>
      </Card>
      <Card className="h-fit">
        <CardHeader icon={Send} title="Send a test e-mail" subtitle={google ? `Sent with Google sign-in from ${data.settings.google_email || 'your Gmail'}` : 'Uses the values in the form (saved or not)'} />
        <div className="space-y-4 p-5">
          <label className="block"><span className="label">Send to</span><input className="input" type="email" value={to} onChange={(e) => setTo(e.target.value)} /></label>
          <Button className="w-full" variant="secondary" disabled={busy === 'test' || !to || (!f.host && !google)} onClick={test}>{busy === 'test' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Send test</Button>
          {result && (
            <p className={`flex gap-2 rounded-2xl p-3 text-sm ${result.ok ? 'bg-emerald-50 text-emerald-800 dark:bg-emerald-500/10 dark:text-emerald-200' : 'bg-red-50 text-red-800 dark:bg-red-500/10 dark:text-red-200'}`}>
              {result.ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 flex-none" /> : <XCircle className="mt-0.5 h-4 w-4 flex-none" />}{result.message}
            </p>
          )}
        </div>
      </Card>
    </div>
    </div>
  )
}
