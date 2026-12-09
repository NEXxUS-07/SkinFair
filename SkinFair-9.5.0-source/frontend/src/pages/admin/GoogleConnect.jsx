import { useEffect, useRef, useState } from 'react'
import { CheckCircle2, ExternalLink, Loader2, LogIn, Save, Unplug } from 'lucide-react'
import { Button, Card, CardHeader } from '../../components/ui'
import { useToast } from '../../context/ToastContext'
import { adminApi, errorMessage } from '../../utils/api'

const STEPS = [
  <>Open <a className="font-semibold text-accent underline" href="https://console.cloud.google.com/projectcreate" target="_blank" rel="noreferrer">console.cloud.google.com</a>, signed in as the Gmail account that should send the e-mails. Create a project named <b>SkinFair</b>.</>,
  <>Search <b>Gmail API</b> in the top search bar and click <b>Enable</b>.</>,
  <>Open <b>Google Auth Platform</b> (or <i>APIs &amp; Services → OAuth consent screen</i>), click <b>Get started</b>: app name <b>SkinFair</b>, your e-mail, audience <b>External</b>, then <b>Create</b>.</>,
  <>Under <b>Audience</b>, click <b>Publish app</b> → <b>Confirm</b> (status <i>In production</i>). Without this, Google ends the connection every 7 days.</>,
  <>Under <b>Clients</b>, click <b>Create client</b> → application type <b>Desktop app</b> → name <b>SkinFair</b> → <b>Create</b>. Copy the <b>Client ID</b> and <b>Client secret</b> into the boxes below and click <b>Save</b>.</>,
  <>Click <b>Connect with Google</b>, choose your Gmail account. Google warns <i>“Google hasn't verified this app”</i>: that is expected for your own app. Click <b>Advanced</b> → <b>Go to SkinFair</b>, tick the Gmail box, then <b>Continue</b>.</>,
]

/** "Connect with Google": send from a Gmail address with Google sign-in (OAuth), no app password. */
export default function GoogleConnect({ settings, onChange }) {
  const toast = useToast()
  const [id, setId] = useState(settings.google_client_id || '')
  const [secret, setSecret] = useState('')
  const [busy, setBusy] = useState('')
  const [waiting, setWaiting] = useState(false)
  const poll = useRef(null)
  useEffect(() => () => clearInterval(poll.current), [])
  useEffect(() => { if (settings.google_connected && waiting) { setWaiting(false); clearInterval(poll.current); toast.success('Gmail connected', `E-mails are sent from ${settings.google_email}`) } }, [settings, waiting, toast])

  const save = async () => {
    setBusy('save')
    try { await adminApi.saveGoogleClient({ client_id: id.trim(), client_secret: secret.trim() || null }); setSecret(''); toast.success('Google client saved'); onChange() } catch (e) { toast.error('Not saved', errorMessage(e)) } finally { setBusy('') }
  }
  const connect = async () => {
    setBusy('connect')
    try {
      const { url } = await adminApi.googleStart()
      window.open(url, '_blank', 'noopener')
      setWaiting(true)
      clearInterval(poll.current)
      let n = 0
      poll.current = setInterval(() => { n += 1; onChange(); if (n > 100) { clearInterval(poll.current); setWaiting(false) } }, 3000)
    } catch (e) { toast.error('Could not start', errorMessage(e)) } finally { setBusy('') }
  }
  const disconnect = async () => {
    if (!window.confirm('Disconnect Gmail? E-mails stop until mail is set up again.')) return
    try { await adminApi.googleDisconnect(); toast.success('Gmail disconnected'); onChange() } catch (e) { toast.error('Could not disconnect', errorMessage(e)) }
  }
  const connected = settings.auth === 'google' && settings.google_connected

  return (
    <Card>
      <CardHeader icon={LogIn} title="Connect with Google (recommended for Gmail)" subtitle="Send from your Gmail address with Google sign-in: no app password needed" />
      <div className="space-y-5 p-5 text-[15px]">
        {connected ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-emerald-50 p-4 text-emerald-900 dark:bg-emerald-500/10 dark:text-emerald-100">
            <p className="flex items-center gap-2 font-semibold"><CheckCircle2 className="h-5 w-5" /> Connected: e-mails are sent from {settings.google_email}</p>
            <Button size="sm" variant="secondary" onClick={disconnect}><Unplug className="h-4 w-4" /> Disconnect</Button>
          </div>
        ) : (
          <ol className="list-decimal space-y-2.5 pl-5 text-ink2">{STEPS.map((s, i) => <li key={i}>{s}</li>)}</ol>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <label><span className="label">Client ID</span><input className="input" placeholder="1234-abc.apps.googleusercontent.com" value={id} onChange={(e) => setId(e.target.value)} /></label>
          <label><span className="label">Client secret</span><input className="input" type="password" autoComplete="off" placeholder={settings.has_google_secret ? '•••••••• (saved, leave empty to keep)' : 'GOCSPX-…'} value={secret} onChange={(e) => setSecret(e.target.value)} /></label>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" onClick={save} disabled={busy === 'save' || id.trim().length < 10 || (!secret && !settings.has_google_secret)}>{busy === 'save' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save</Button>
          <Button onClick={connect} disabled={!settings.has_google_secret || busy === 'connect'}>{busy === 'connect' || waiting ? <Loader2 className="h-4 w-4 animate-spin" /> : <ExternalLink className="h-4 w-4" />} {connected ? 'Connect another account' : 'Connect with Google'}</Button>
          {waiting && <span className="text-sm text-muted">Finish in the browser window that opened; this page updates by itself.</span>}
        </div>
        <p className="text-xs text-muted">Only a refresh token is stored, encrypted. Running SkinFair on a web server instead of the desktop app? Create a <b>Web application</b> client with the redirect URI <code>{window.location.origin}/</code>.</p>
      </div>
    </Card>
  )
}
