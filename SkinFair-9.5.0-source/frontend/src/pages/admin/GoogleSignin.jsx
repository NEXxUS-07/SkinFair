import { useEffect, useState } from 'react'
import { CheckCircle2, Copy, ExternalLink } from 'lucide-react'
import { GoogleButton } from '../../components/AuthShell'
import { Button, Card, CardHeader, ErrorAlert, Skeleton } from '../../components/ui'
import { useToast } from '../../context/ToastContext'
import api, { errorMessage } from '../../utils/api'

const G = () => <svg viewBox="0 0 48 48" className="h-5 w-5"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" /><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" /><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" /><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" /></svg>

/** Super admin: Google sign-in for the browser, the desktop app and the phone app. */
export default function GoogleSignin() {
  const toast = useToast()
  const [d, setD] = useState(null)
  const [err, setErr] = useState('')
  const [cid, setCid] = useState('')
  const [secret, setSecret] = useState('')
  const load = () => api.get('/admin/google-signin').then((r) => { setD(r.data); setCid(r.data.client_id || '') }).catch((e) => setErr(errorMessage(e)))
  useEffect(() => { load() }, [])
  const copy = (v) => navigator.clipboard?.writeText(v).then(() => toast.success('Copied'))
  const save = async (e) => {
    e.preventDefault()
    try { setD((await api.put('/admin/google-signin', { client_id: cid, ...(secret ? { client_secret: secret } : {}) })).data); setSecret(''); toast.success('Saved', 'The sign-in pages show "Continue with Google" now.') }
    catch (e2) { toast.error('Not saved', errorMessage(e2)) }
  }
  if (err) return <ErrorAlert message={err} onRetry={load} />
  if (!d) return <Skeleton className="h-72" />
  const Row = ({ label, value }) => (
    <div className="flex items-center justify-between gap-2 rounded-xl bg-subtle px-3 py-2 text-xs"><span className="text-muted">{label}</span><span className="flex min-w-0 items-center gap-2"><code className="truncate font-semibold text-ink">{value}</code><button type="button" onClick={() => copy(value)} aria-label={`Copy ${label}`} className="text-muted hover:text-ink"><Copy className="h-3.5 w-3.5" /></button></span></div>
  )
  return (
    <Card>
      <CardHeader icon={G} title="Sign in with Google" subtitle="Patients and staff sign in or sign up with their Google account, on the computer and in the phone app. New Google accounts are patients." />
      <div className="space-y-5 px-5 pb-5">
        <div className="flex flex-wrap gap-2 text-xs font-semibold">
          <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 ${d.web ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300' : 'bg-subtle text-muted'}`}>{d.web && <CheckCircle2 className="h-3.5 w-3.5" />} Browser & desktop {d.web ? 'on' : 'off'}</span>
          <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 ${d.app ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300' : 'bg-subtle text-muted'}`}>{d.app && <CheckCircle2 className="h-3.5 w-3.5" />} Phone app {d.app ? 'on' : 'off'}</span>
        </div>
        <ol className="list-decimal space-y-2 pl-5 text-sm text-ink2">
          <li>Open <a href="https://console.cloud.google.com/apis/credentials" target="_blank" rel="noreferrer" className="font-semibold text-accent underline">Google Cloud → Credentials <ExternalLink className="inline h-3 w-3" /></a> and create an <b>OAuth client ID</b> of type <b>Web application</b>. Add this redirect address:
            <div className="mt-1.5"><Row label="Redirect URI" value={d.redirect_uri} /></div></li>
          <li>For the phone app, create a second OAuth client ID of type <b>Android</b> with:
            <div className="mt-1.5 space-y-1.5"><Row label="Package name" value={d.android_package} /><Row label="SHA-1 fingerprint" value={d.android_sha1} /></div></li>
          <li>Paste the <b>Web</b> client's ID and secret below (never the Android client's ID). The secret is stored encrypted and never shown again.</li>
          <li>Both clients must be in the <b>same Google Cloud project</b>. On the <b>OAuth consent screen</b>, publish the app (or add each Google account as a test user).</li>
        </ol>
        {!/^https:\/\//.test(d.redirect_uri || '') && (
          <p className="rounded-xl bg-amber-50 p-3 text-xs text-amber-900 ring-1 ring-amber-200 dark:bg-amber-500/10 dark:text-amber-100 dark:ring-amber-500/20" data-testid="google-local-note">
            This server's address is local ({(d.redirect_uri || '').split('/api')[0]}). Google sign-in in a browser works only on this computer, and phones use Android's
            account picker (step 2). Signing in through the phone's browser needs a public https address for the server.</p>
        )}
        <form onSubmit={save} className="space-y-3">
          <input className="input" placeholder="1234567890-abc….apps.googleusercontent.com" value={cid} onChange={(e) => setCid(e.target.value)} disabled={d.from_environment} aria-label="Client ID" />
          <input className="input" type="password" autoComplete="off" placeholder={d.has_secret ? 'Client secret saved (leave empty to keep it)' : 'Client secret'} value={secret} onChange={(e) => setSecret(e.target.value)} disabled={d.from_environment} aria-label="Client secret" />
          {d.from_environment && <p className="text-xs text-muted">Set by the server's environment (GOOGLE_CLIENT_ID).</p>}
          <Button type="submit" disabled={d.from_environment}>Save</Button>
        </form>
        <div className="max-w-sm opacity-90"><p className="mb-1.5 text-xs font-semibold text-muted">Preview</p><GoogleButton onClick={() => {}} /></div>
      </div>
    </Card>
  )
}
