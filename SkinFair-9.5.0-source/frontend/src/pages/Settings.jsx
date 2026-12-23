import { feel, feelPrefs, setFeelPref } from '../utils/feel'
import QrCard from '../components/QrCard'
import { useEffect, useMemo, useState } from 'react'
import { Navigate, useSearchParams } from 'react-router-dom'
import { Activity, Bell, Camera, Cpu, Clock, Fingerprint, Globe2, Info, Languages, Mail, CheckCircle2, Copy, Download, Inbox, KeyRound, Laptop, Loader2, LogOut, MailWarning, Monitor, Moon, Palette, ShieldCheck, Smartphone, Sun, UserRound , Volume2, RotateCcw, ZoomIn, ZoomOut, Vibrate } from 'lucide-react'
import { PasswordMeter, passwordScore } from '../components/AuthShell'
import Avatar from '../components/Avatar'
import { Badge, Button, Card, CardHeader, EmptyState, ErrorAlert, PageHeader, Skeleton, Tabs } from '../components/ui'
import { playTone, setSoundsOn, soundsOn } from '../utils/sound'
import { useAuth } from '../context/AuthContext'
import { COLORS, STYLES, useTheme } from '../context/ThemeContext'
import { LANGUAGES, useI18n } from '../i18n'
import { useToast } from '../context/ToastContext'
import useAsync from '../hooks/useAsync'
import api, { adminApi, authApi, download, errorMessage, metricsApi, myDataApi, notificationApi, passkeyApi } from '../utils/api'
import { createPasskey, passkeyError, passkeysSupported } from '../utils/webauthn'
import { desktop, isDesktop } from '../utils/desktop'
import { ONLINE_SERVER, biometricAvailable, biometricEnabled, getServer, homeServer, instantAlertsOn, isNative, setBiometric, setHomeServer, setInstantAlerts, setServer, startBackgroundCheck, unlockWithBiometric } from '../utils/native'
import { fmtDate, timeAgo } from '../utils/classes'
import { getEngine, setEngine } from '../utils/deviceChecks'
import { WEIGHTS, ZOOM_MAX, ZOOM_MIN, getWeight, getZoom, onDisplayChange, setWeight, setZoom, zoomBy } from '../utils/display'
import { deviceTimeZone, setTimeSettings, timeZones, tzOptions, useNow, useTimeSettings } from '../utils/clock'

function Toggle({ checked, onChange, label, text, disabled }) {
  return (
    <label className="flex cursor-pointer items-start justify-between gap-4 py-3">
      <span><span className="block text-sm font-medium text-ink">{label}</span><span className="block text-xs text-muted">{text}</span></span>
      <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={() => onChange(!checked)}
        className={`relative h-7 w-12 flex-none rounded-full transition ${checked ? 'bg-brand-600' : 'bg-line'} disabled:opacity-50`}>
        <span className={`absolute top-1 h-5 w-5 rounded-full bg-white shadow transition-all ${checked ? 'left-6' : 'left-1'}`} />
      </button>
    </label>
  )
}

/** Patients can ask for a clinician / researcher account; a super admin approves it. */
export function AccountType() {
  const { user, refresh } = useAuth()
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  if (!user || (user.role !== 'patient' && !user.requested_role)) return null
  const ask = async (role) => {
    setBusy(true)
    try { await api.post('/auth/me/role-request', { role }); await refresh(); toast.success(role ? 'Request sent' : 'Request withdrawn', role ? 'The super admin will approve or reject it. You get a notification.' : '') }
    catch (e) { toast.error('Not sent', errorMessage(e)) } finally { setBusy(false) }
  }
  return (
    <Card>
      <CardHeader icon={UserRound} title="Account type" subtitle="You use SkinFair as a patient. Doctors and researchers can ask the clinic for their account type." />
      <div className="flex flex-wrap items-center gap-2 px-5 pb-5">
        {user.requested_role ? (
          <>
            <span className="inline-flex items-center gap-2 rounded-full bg-amber-500/12 px-3 py-1.5 text-sm font-semibold text-amber-700 dark:text-amber-300"><Clock className="h-4 w-4" /> {user.requested_role === 'clinician' ? 'Clinician' : 'Researcher'} account requested: waiting for approval</span>
            <Button size="sm" variant="secondary" disabled={busy} onClick={() => ask(null)}>Withdraw</Button>
          </>
        ) : (
          <>
            <Button size="sm" variant="secondary" disabled={busy} onClick={() => ask('clinician')}>I am a clinician</Button>
            <Button size="sm" variant="secondary" disabled={busy} onClick={() => ask('researcher')}>I am a researcher</Button>
          </>
        )}
      </div>
    </Card>
  )
}

export function Profile() {
  const { user, refresh } = useAuth()
  const toast = useToast()
  const [name, setName] = useState(user?.full_name || '')
  const [busy, setBusy] = useState(false)
  const [uploading, setUploading] = useState(false)
  const upload = async (file) => {
    if (file.size > 5 * 1024 * 1024) return toast.error('Picture too large', 'Use a picture smaller than 5 MB')
    setUploading(true)
    try { await authApi.uploadAvatar(file); await refresh(); toast.success('Profile picture updated') } catch (err) { toast.error('Upload failed', errorMessage(err)) } finally { setUploading(false) }
  }
  const [med, setMed] = useState({ allergies: user?.allergies || '', emergency_contact: user?.emergency_contact || '' })
  const removePic = async () => { try { await authApi.removeAvatar(); await refresh() } catch (err) { toast.error('Could not remove', errorMessage(err)) } }
  const save = async (e) => {
    e.preventDefault()
    setBusy(true)
    try { await authApi.updateMe({ full_name: name, allergies: med.allergies, emergency_contact: med.emergency_contact }); await refresh(); toast.success('Profile updated') } catch (err) { toast.error('Update failed', errorMessage(err)) } finally { setBusy(false) }
  }
  return (
    <Card>
      <div className="flex flex-wrap items-center gap-4 border-b border-line/70 p-5">
        <div className="relative">
          <Avatar name={user?.full_name} src={user?.avatar_url} size="h-20 w-20" />
          <label className="absolute -bottom-1 -right-1 flex h-8 w-8 cursor-pointer items-center justify-center rounded-full bg-brand-600 text-white shadow ring-2 ring-surface hover:bg-brand-700" title="Change profile picture">
            {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Camera className="h-4 w-4" />}
            <input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" aria-label="Upload a profile picture" onChange={(e) => { const f = e.target.files?.[0]; if (f) upload(f); e.target.value = '' }} />
          </label>
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-lg font-medium text-ink">{user?.full_name}</p>
          <p className="text-sm text-muted">{user?.email}</p>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            <Badge tone="accent">{user?.role === 'super_admin' ? 'Super admin' : user?.role}</Badge>
            {user?.email_verified ? <Badge tone="green"><CheckCircle2 className="h-3 w-3" /> E-mail verified</Badge> : <Badge tone="amber">E-mail not verified</Badge>}
            {user?.google_linked && <Badge>Google linked</Badge>}
          </div>
        </div>
        <div className="text-right">
          <p className="text-xs text-muted">Member since {user?.created_at ? fmtDate(user.created_at) : '—'}</p>
          {user?.avatar_url && <button type="button" onClick={removePic} className="mt-1 text-xs font-semibold text-red-600 hover:underline dark:text-red-400">Remove picture</button>}
        </div>
      </div>
      <form onSubmit={save} className="grid gap-3 p-5 sm:grid-cols-2 sm:items-end">
        <label className="sm:col-span-2" htmlFor="fullname"><span className="label">Full name</span><input id="fullname" className="input" value={name} onChange={(e) => setName(e.target.value)} minLength={2} required /></label>
        <label htmlFor="allergies"><span className="label">Allergies</span><input id="allergies" className="input" maxLength={300} placeholder="e.g. penicillin, latex (leave empty if none)" value={med.allergies} onChange={(e) => setMed({ ...med, allergies: e.target.value })} /></label>
        <label htmlFor="emergency"><span className="label">Emergency contact</span><input id="emergency" className="input" maxLength={160} placeholder="Name and phone number" value={med.emergency_contact} onChange={(e) => setMed({ ...med, emergency_contact: e.target.value })} /></label>
        <p className="text-xs text-muted sm:col-span-2">Shown on your medical identity card in the e-mails you send to your care team.</p>
        <Button className="sm:col-span-2 sm:justify-self-end" type="submit" disabled={busy || name.trim().length < 2}>{busy && <Loader2 className="h-4 w-4 animate-spin" />} Save</Button>
      </form>
    </Card>
  )
}

function RecoveryCodes({ codes, onDone }) {
  const toast = useToast()
  const text = `SkinFair recovery codes (each works once)\n\n${codes.join('\n')}\n`
  const download = () => {
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' }))
    a.download = 'skinfair-recovery-codes.txt'
    a.click()
    URL.revokeObjectURL(a.href)
  }
  return (
    <div className="space-y-4">
      <p className="text-sm text-ink2">Save these recovery codes somewhere safe. Each one signs you in once if you lose your phone. <b>They will not be shown again.</b></p>
      <ul className="grid grid-cols-2 gap-2 rounded-2xl bg-subtle p-4 font-mono text-sm text-ink sm:grid-cols-5" aria-label="Recovery codes">
        {codes.map((c) => <li key={c}>{c}</li>)}
      </ul>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" size="sm" onClick={download}><Download className="h-3.5 w-3.5" /> Download</Button>
        <Button variant="secondary" size="sm" onClick={() => navigator.clipboard?.writeText(text).then(() => toast.success('Copied'))}><Copy className="h-3.5 w-3.5" /> Copy</Button>
        <Button size="sm" onClick={onDone}>I have saved them</Button>
      </div>
    </div>
  )
}

function TwoFactor() {
  const { refresh } = useAuth()
  const toast = useToast()
  const st = useAsync(() => authApi.twofa(), [])
  const [step, setStep] = useState('idle') // idle | password | scan | codes | disable | regen
  const [pw, setPw] = useState('')
  const [code, setCode] = useState('')
  const [setup, setSetup] = useState(null)
  const [codes, setCodes] = useState([])
  const [busy, setBusy] = useState(false)
  const reset = () => { setStep('idle'); setPw(''); setCode(''); setSetup(null) }
  const run = async (fn) => { setBusy(true); try { await fn() } catch (e) { toast.error('Two-factor authentication', errorMessage(e)) } finally { setBusy(false) } }

  const start = () => run(async () => { setSetup(await authApi.twofaSetup(pw)); setPw(''); setStep('scan') })
  const enable = () => run(async () => { const r = await authApi.twofaEnable(code); setCodes(r.recovery_codes); setCode(''); setStep('codes'); await refresh(); st.reload() })
  const disable = () => run(async () => { await authApi.twofaDisable(pw, code); toast.success('Two-factor authentication is off'); reset(); await refresh(); st.reload() })
  const regen = () => run(async () => { const r = await authApi.twofaRecoveryCodes(code); setCodes(r.recovery_codes); setCode(''); setStep('codes'); st.reload() })
  const on = st.data?.enabled
  // recovery codes (letters + dash) are only accepted when turning 2FA off; elsewhere digits only
  const allowRecovery = step === 'disable'
  const codeInput = (
    <input aria-label={allowRecovery ? 'Code from your authenticator app or a recovery code' : '6-digit code from your authenticator app'}
      inputMode={allowRecovery ? 'text' : 'numeric'} autoComplete="one-time-code" placeholder="123456"
      className="input h-11 w-40 text-center font-mono tracking-[.3em]" value={code}
      onChange={(e) => setCode(allowRecovery ? e.target.value.replace(/\s/g, '').slice(0, 14) : e.target.value.replace(/\D/g, '').slice(0, 6))} />
  )

  return (
    <Card>
      <CardHeader icon={ShieldCheck} title="Two-factor authentication" subtitle="A code from an authenticator app (Google Authenticator, Microsoft Authenticator, Authy, 1Password…) is needed at sign-in"
        action={st.data && <Badge tone={on ? 'green' : 'neutral'}>{on ? `On · ${st.data.recovery_codes_left} recovery codes left` : 'Off'}</Badge>} />
      <div className="p-5">
        {st.loading && <Skeleton className="h-16" />}
        {step === 'codes' && <RecoveryCodes codes={codes} onDone={reset} />}
        {step === 'idle' && st.data && !on && <Button onClick={() => setStep('password')}><ShieldCheck className="h-4 w-4" /> Turn on two-factor authentication</Button>}
        {step === 'idle' && on && (
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => setStep('regen')}><KeyRound className="h-4 w-4" /> New recovery codes</Button>
            <Button variant="ghost" className="text-red-600 dark:text-red-400" onClick={() => setStep('disable')}>Turn off</Button>
          </div>
        )}
        {step === 'password' && (
          <form onSubmit={(e) => { e.preventDefault(); start() }} className="flex flex-wrap items-end gap-3">
            <label htmlFor="tfpw" className="flex-1"><span className="label">Confirm your password to continue</span>
              <input id="tfpw" type="password" autoComplete="current-password" className="input" value={pw} onChange={(e) => setPw(e.target.value)} required /></label>
            <Button type="submit" disabled={busy || !pw}>{busy && <Loader2 className="h-4 w-4 animate-spin" />} Continue</Button>
            <Button type="button" variant="ghost" onClick={reset}>Cancel</Button>
          </form>
        )}
        {step === 'scan' && setup && (
          <div className="grid gap-6 md:grid-cols-[200px_minmax(0,1fr)]">
            <img src={`data:image/svg+xml;utf8,${encodeURIComponent(setup.qr_svg)}`} alt="QR code to add SkinFair to your authenticator app" className="h-[200px] w-[200px] rounded-2xl bg-white p-2 ring-1 ring-line" />
            <div className="space-y-4 text-sm">
              <ol className="list-decimal space-y-1.5 pl-5 text-ink2">
                <li>Open your authenticator app and add an account.</li>
                <li>Scan the QR code, or enter this key manually:<br /><code className="mt-1 inline-block select-all rounded-lg bg-subtle px-2 py-1 font-mono text-ink">{setup.secret}</code></li>
                <li>Enter the <b>6-digit number</b> the app shows for SkinFair (not the key above).</li>
              </ol>
              <form onSubmit={(e) => { e.preventDefault(); enable() }} className="flex flex-wrap items-center gap-2">
                {codeInput}
                <Button type="submit" disabled={busy || code.length !== 6}>{busy && <Loader2 className="h-4 w-4 animate-spin" />} Verify and turn on</Button>
                <Button type="button" variant="ghost" onClick={reset}>Cancel</Button>
              </form>
              <p className="text-xs text-muted">Turning it on signs out your other devices.</p>
            </div>
          </div>
        )}
        {(step === 'disable' || step === 'regen') && (
          <form onSubmit={(e) => { e.preventDefault(); step === 'disable' ? disable() : regen() }} className="flex flex-wrap items-end gap-3">
            {step === 'disable' && <label htmlFor="tfpw2"><span className="label">Password</span><input id="tfpw2" type="password" autoComplete="current-password" className="input h-11" value={pw} onChange={(e) => setPw(e.target.value)} required /></label>}
            <label><span className="label">{step === 'disable' ? 'Code or recovery code' : 'Code from your app'}</span>{codeInput}</label>
            <Button type="submit" variant={step === 'disable' ? 'danger' : 'primary'} disabled={busy || code.length < 6}>{busy && <Loader2 className="h-4 w-4 animate-spin" />} {step === 'disable' ? 'Turn off' : 'Generate new codes'}</Button>
            <Button type="button" variant="ghost" onClick={reset}>Cancel</Button>
          </form>
        )}
      </div>
    </Card>
  )
}

const ACTION_LABEL = { 'auth.login': 'Signed in', 'auth.logout': 'Signed out', 'auth.logout_all': 'Signed out other devices', 'auth.token': 'API token issued',
  'auth.password_change': 'Password changed', 'auth.password_reset': 'Password reset', 'auth.2fa_enable': 'Two-factor turned on',
  'auth.2fa_disable': 'Two-factor turned off', 'auth.2fa_verify': 'Two-factor code', 'auth.2fa_recovery_codes': 'New recovery codes',
  'auth.session_revoke': 'Device signed out', 'auth.email_verified': 'E-mail verified', 'auth.register': 'Account created' }

function EmailCodes() {
  const { refresh } = useAuth()
  const toast = useToast()
  const st = useAsync(() => authApi.twofa(), [])
  const [step, setStep] = useState('idle') // idle | password | code | codes | disable
  const [pw, setPw] = useState('')
  const [code, setCode] = useState('')
  const [hint, setHint] = useState('')
  const [codes, setCodes] = useState([])
  const [busy, setBusy] = useState(false)
  const reset = () => { setStep('idle'); setPw(''); setCode('') }
  const run = async (fn) => { setBusy(true); try { await fn() } catch (e) { toast.error('Sign-in codes by e-mail', errorMessage(e)) } finally { setBusy(false) } }
  const start = () => run(async () => { const d = await authApi.email2faSetup(pw); setHint(d.email_hint); setPw(''); setStep('code') })
  const enable = () => run(async () => {
    const r = await authApi.email2faEnable(code)
    setCode(''); await refresh(); st.reload()
    if (r.recovery_codes) { setCodes(r.recovery_codes); setStep('codes') } else { toast.success('Sign-in codes by e-mail are on'); reset() }
  })
  const disable = () => run(async () => { const r = await authApi.email2faDisable(pw); toast.success('Done', r.message); reset(); await refresh(); st.reload() })
  const forget = (id) => run(async () => { await (id ? authApi.forgetDevice(id) : authApi.forgetAllDevices()); toast.success(id ? 'Device forgotten' : 'All devices forgotten'); st.reload() })
  const d = st.data
  const on = d?.email_enabled

  return (
    <Card>
      <CardHeader icon={Mail} title="Sign-in codes by e-mail" subtitle="A 6-digit code is e-mailed to you each time you sign in on a new device"
        action={d && <Badge tone={on ? 'green' : d.policy_required && !d.enabled ? 'amber' : 'neutral'}>{on ? 'On' : d.policy_required && !d.enabled ? 'Required by your organisation' : 'Off'}</Badge>} />
      <div className="space-y-5 p-5">
        {st.loading && <Skeleton className="h-16" />}
        {d?.policy_required && !on && !d.enabled && (
          <p className="rounded-2xl bg-amber-50 p-3 text-sm text-amber-800 dark:bg-amber-500/10 dark:text-amber-200">Your organisation requires two-step verification. Until you turn on an authenticator app, a code is e-mailed to {d.email_hint} at sign-in.</p>
        )}
        {step === 'codes' && <RecoveryCodes codes={codes} onDone={reset} />}
        {step === 'idle' && d && !on && <Button onClick={() => setStep('password')}><Mail className="h-4 w-4" /> Turn on e-mail codes</Button>}
        {step === 'idle' && on && <Button variant="ghost" className="text-red-600 dark:text-red-400" onClick={() => setStep('disable')}>Turn off</Button>}
        {(step === 'password' || step === 'disable') && (
          <form onSubmit={(e) => { e.preventDefault(); step === 'password' ? start() : disable() }} className="flex flex-wrap items-end gap-3">
            <label htmlFor="ecpw" className="flex-1"><span className="label">Confirm your password</span>
              <input id="ecpw" type="password" autoComplete="current-password" className="input" value={pw} onChange={(e) => setPw(e.target.value)} required /></label>
            <Button type="submit" variant={step === 'disable' ? 'danger' : 'primary'} disabled={busy || !pw}>{busy && <Loader2 className="h-4 w-4 animate-spin" />} {step === 'disable' ? 'Turn off' : 'Send me a code'}</Button>
            <Button type="button" variant="ghost" onClick={reset}>Cancel</Button>
          </form>
        )}
        {step === 'code' && (
          <form onSubmit={(e) => { e.preventDefault(); enable() }} className="space-y-3">
            <p className="text-sm text-ink2">We sent a code to <b>{hint}</b>. Enter it to confirm the address works.</p>
            <div className="flex flex-wrap items-center gap-2">
              <input aria-label="6-digit code from the e-mail" inputMode="numeric" autoComplete="one-time-code" placeholder="123456"
                className="input h-11 w-40 text-center font-mono tracking-[.3em]" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} />
              <Button type="submit" disabled={busy || code.length !== 6}>{busy && <Loader2 className="h-4 w-4 animate-spin" />} Verify and turn on</Button>
              <Button type="button" variant="ghost" onClick={reset}>Cancel</Button>
            </div>
          </form>
        )}
        {d && (
          <div>
            <div className="mb-2 flex items-center justify-between gap-3">
              <p className="text-sm font-medium text-ink">Trusted devices <span className="font-normal text-muted">· skip the code for 30 days</span></p>
              {d.trusted_devices.length > 0 && <Button size="sm" variant="ghost" onClick={() => forget(null)}>Forget all</Button>}
            </div>
            {d.trusted_devices.length === 0 ? <p className="text-sm text-muted">No trusted devices. Tick &ldquo;Trust this device&rdquo; when you enter a code to add one.</p> : (
              <ul className="divide-y divide-line rounded-2xl ring-1 ring-line">
                {d.trusted_devices.map((t) => (
                  <li key={t.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
                    <span className="flex items-center gap-2 text-ink2"><Laptop className="h-4 w-4 text-muted" />{t.device}<span className="text-xs text-muted">· until {fmtDate(t.expires_at)}</span></span>
                    <button onClick={() => forget(t.id)} className="text-xs font-semibold text-red-600 hover:underline dark:text-red-400">Forget</button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </Card>
  )
}

function Passkeys() {
  const toast = useToast()
  const st = useAsync(() => passkeyApi.list(), [])
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  if (!passkeysSupported()) return null
  const add = async () => {
    setBusy(true)
    try {
      const cred = await createPasskey(await passkeyApi.registerOptions())
      await passkeyApi.registerVerify(cred, name || navigator.platform || 'Passkey')
      setName(''); st.reload(); toast.success('Passkey added', 'You can now sign in without a password on this device.')
    } catch (e) { toast.error('Passkey not added', passkeyError(e) || errorMessage(e)) } finally { setBusy(false) }
  }
  const remove = async (k) => {
    if (!window.confirm(`Remove the passkey "${k.name}"?`)) return
    try { await passkeyApi.remove(k.id); st.reload() } catch (e) { toast.error('Could not remove', errorMessage(e)) }
  }
  return (
    <Card>
      <CardHeader icon={Fingerprint} title="Passkeys" subtitle="Sign in with your fingerprint, face or device PIN, or a security key. No password or code needed." />
      <div className="space-y-4 p-5">
        {st.data?.length > 0 && (
          <ul className="divide-y divide-line rounded-2xl ring-1 ring-line">
            {st.data.map((k) => (
              <li key={k.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
                <span className="flex items-center gap-2 text-ink2"><Fingerprint className="h-4 w-4 text-muted" />{k.name}<span className="text-xs text-muted">· added {fmtDate(k.created_at)}{k.last_used_at ? ` · used ${timeAgo(k.last_used_at)}` : ''}</span></span>
                <button onClick={() => remove(k)} className="text-xs font-semibold text-red-600 hover:underline dark:text-red-400">Remove</button>
              </li>
            ))}
          </ul>
        )}
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex-1"><span className="label">Name (optional)</span><input className="input" placeholder="Work laptop" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} /></label>
          <Button onClick={add} disabled={busy}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Fingerprint className="h-4 w-4" />} Add a passkey</Button>
        </div>
      </div>
    </Card>
  )
}

export function MyData() {
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  const go = async () => {
    setBusy(true)
    try { download(await myDataApi.export(), `skinfair-my-data-${new Date().toISOString().slice(0, 10)}.zip`); toast.success('Your data is downloading') } catch (e) { toast.error('Could not export', errorMessage(e)) } finally { setBusy(false) }
  }
  return (
    <Card>
      <CardHeader icon={Download} title="Download my data" subtitle="Everything SkinFair holds about you: analyses with photos, check-ups and messages, as a zip file."
        action={<Button variant="secondary" onClick={go} disabled={busy}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />} Download</Button>} />
    </Card>
  )
}

export function RecentActivity() {
  const act = useAsync(() => authApi.activity(), [])
  return (
    <Card>
      <CardHeader icon={Activity} title="Recent account activity" subtitle="Sign-ins and security changes on your account" />
      {act.loading && <div className="p-5"><Skeleton className="h-24" /></div>}
      {act.error && <div className="p-5"><ErrorAlert message={act.error} onRetry={act.reload} /></div>}
      <ul className="max-h-80 divide-y divide-line/70 overflow-y-auto">
        {act.data?.map((a, i) => (
          <li key={i} className="flex items-center gap-3 px-5 py-3 text-sm">
            <span className={`h-2 w-2 flex-none rounded-full ${a.outcome === 'failure' ? 'bg-red-500' : a.outcome === 'mfa_required' ? 'bg-amber-400' : 'bg-brand-500'}`} />
            <span className="min-w-0 flex-1"><span className="font-medium text-ink">{ACTION_LABEL[a.action] || a.action}</span>
              {a.outcome !== 'success' && <span className="ml-1.5 text-xs text-muted">({a.outcome === 'mfa_required' ? 'waiting for code' : 'failed'})</span>}
              <span className="block truncate text-xs text-muted">{a.device} · {a.ip || 'unknown IP'}</span></span>
            <span className="whitespace-nowrap text-xs text-muted">{timeAgo(a.created_at)}</span>
          </li>
        ))}
      </ul>
    </Card>
  )
}

function Security() {
  const toast = useToast()
  const [pw, setPw] = useState({ current_password: '', new_password: '', confirm: '' })
  const [busy, setBusy] = useState('')
  const sessions = useAsync(() => authApi.sessions(), [])
  const savePw = async (e) => {
    e.preventDefault()
    if (!passwordScore(pw.new_password).ok) return toast.error('Password too weak', 'Use at least 8 characters with letters and numbers.')
    if (pw.new_password !== pw.confirm) return toast.error('Passwords do not match')
    setBusy('pw')
    try {
      await authApi.changePassword({ current_password: pw.current_password, new_password: pw.new_password })
      setPw({ current_password: '', new_password: '', confirm: '' })
      toast.success('Password changed', 'Your other devices were signed out.')
      sessions.reload()
    } catch (err) { toast.error('Could not change password', errorMessage(err)) } finally { setBusy('') }
  }
  const revoke = async (id) => {
    setBusy(id)
    try { await authApi.revokeSession(id); toast.success('Device signed out'); sessions.reload() } catch (err) { toast.error('Failed', errorMessage(err)) } finally { setBusy('') }
  }
  const all = async () => {
    setBusy('all')
    try { const r = await authApi.logoutAll(); toast.success(r.message); sessions.reload() } catch (err) { toast.error('Failed', errorMessage(err)) } finally { setBusy('') }
  }
  const DeviceIcon = (d) => (/iOS|Android/.test(d) ? Smartphone : /Desktop app/.test(d) ? Monitor : Laptop)
  return (
    <div className="space-y-6">
      <TwoFactor />
      <EmailCodes />
      <Passkeys />
      <Card>
        <CardHeader icon={KeyRound} title="Change password" subtitle="Changing it signs out every other device" />
        <form onSubmit={savePw} className="grid gap-4 p-5 sm:grid-cols-3">
          <label htmlFor="cur"><span className="label">Current password</span><input id="cur" type="password" className="input" value={pw.current_password} onChange={(e) => setPw({ ...pw, current_password: e.target.value })} required autoComplete="current-password" /></label>
          <div><label htmlFor="new" className="label">New password</label><input id="new" type="password" className="input" value={pw.new_password} onChange={(e) => setPw({ ...pw, new_password: e.target.value })} required minLength={8} autoComplete="new-password" /><PasswordMeter value={pw.new_password} /></div>
          <label htmlFor="conf"><span className="label">Confirm</span><input id="conf" type="password" className="input" value={pw.confirm} onChange={(e) => setPw({ ...pw, confirm: e.target.value })} required autoComplete="new-password" /></label>
          <div className="sm:col-span-3"><Button type="submit" disabled={busy === 'pw'}>{busy === 'pw' && <Loader2 className="h-4 w-4 animate-spin" />} Update password</Button></div>
        </form>
      </Card>
      <Card>
        <CardHeader icon={ShieldCheck} title="Signed-in devices" subtitle="We e-mail you when a new device signs in"
          action={<Button variant="secondary" size="sm" onClick={all} disabled={busy === 'all' || (sessions.data || []).length < 2}><LogOut className="h-3.5 w-3.5" /> Sign out other devices</Button>} />
        {sessions.loading && <div className="p-5"><Skeleton className="h-24" /></div>}
        {sessions.error && <div className="p-5"><ErrorAlert message={sessions.error} onRetry={sessions.reload} /></div>}
        <ul className="divide-y divide-line/70">
          {sessions.data?.map((s) => {
            const I = DeviceIcon(s.device)
            return (
              <li key={s.id} className="flex items-center gap-4 px-5 py-4">
                <div className="flex h-11 w-11 flex-none items-center justify-center rounded-full bg-subtle"><I className="h-5 w-5 text-ink2" /></div>
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-ink">{s.device}{s.current && <Badge tone="green">This device</Badge>}{s.method !== 'password' && <Badge className="capitalize">{s.method}</Badge>}</p>
                  <p className="text-xs text-muted">{s.ip || 'unknown IP'} · signed in {fmtDate(s.created_at)} · active {timeAgo(s.last_used_at)}</p>
                </div>
                {!s.current && <Button variant="ghost" size="sm" onClick={() => revoke(s.id)} disabled={busy === s.id}>Sign out</Button>}
              </li>
            )
          })}
        </ul>
      </Card>
      <RecentActivity />
    </div>
  )
}

function Notifications() {
  const { user, setUser } = useAuth()
  const toast = useToast()
  const [busy, setBusy] = useState('')
  const set = async (k, v) => {
    setBusy(k)
    try { setUser(await authApi.updateMe({ [k]: v })); toast.success('Preference saved') } catch (err) { toast.error('Failed', errorMessage(err)) } finally { setBusy('') }
  }
  const [sounds, setSounds] = useState(soundsOn)
  return (
    <div className="space-y-6">
    <Card className="flex flex-wrap items-center justify-between gap-3 p-5" data-testid="tour-again">
      <div><p className="font-bold text-ink">Quick tour</p><p className="text-sm text-muted">The short animated tour for your account type.</p></div>
      <Button variant="secondary" onClick={() => window.dispatchEvent(new Event('sf-show-tour'))}><RotateCcw className="h-4 w-4" /> Show the tour again</Button>
    </Card>
    <EngineCard />
    <Card>
      <CardHeader icon={Volume2} title="Sounds and alerts on this device" subtitle="Live notifications pop up on this device and your phone. Alerts from the care team always show full screen." />
      <div className="divide-y divide-line/70 px-5">
        <Toggle label="Play sounds" text="A soft chime for new messages and a tone for alerts (urgent alerts ring until you confirm them)." checked={sounds} onChange={(v) => { setSoundsOn(v); setSounds(v); if (v) playTone('message') }} />
        <div className="flex flex-wrap items-center gap-2 py-4">
          <span className="mr-2 text-sm font-medium text-ink">Hear the tones:</span>
          {[['message', 'Message'], ['info', 'Notice'], ['important', 'Important'], ['urgent', 'Urgent']].map(([k, l]) => (
            <button key={k} type="button" onClick={() => playTone(k)} disabled={!sounds} className="pill-btn !h-9 text-xs disabled:opacity-40"><Volume2 className="h-3.5 w-3.5" /> {l}</button>
          ))}
        </div>
      </div>
    </Card>
    <Card>
      <CardHeader icon={Bell} title="E-mail notifications" subtitle={`Sent to ${user?.email}`} />
      <div className="divide-y divide-line/70 px-5">
        <Toggle label="Sign-in e-mails" text="E-mail me a short &quot;signed in successfully&quot; note each time I sign in." checked={user?.notify_login_alerts} disabled={busy === 'notify_login_alerts'} onChange={(v) => set('notify_login_alerts', v)} />
        <Toggle label={user?.role === 'patient' ? 'Self-check reminders' : 'Follow-up reminders'} text={user?.role === 'patient' ? 'A monthly reminder to check your skin, and a reminder when a spot needs a follow-up photo.' : 'Remind me when a medium/high-risk lesion with a patient ID has no follow-up image after 30 days.'} checked={user?.notify_reminders} disabled={busy === 'notify_reminders'} onChange={(v) => set('notify_reminders', v)} />
        <Toggle label="Weekly summary" text="A short weekly digest of my analyses, high-risk findings and saved cases." checked={user?.notify_digest} disabled={busy === 'notify_digest'} onChange={(v) => set('notify_digest', v)} />
      </div>
    </Card>
    </div>
  )
}

function Appearance() {
  const { mode, setMode, color, setColor, uiStyle, setUiStyle } = useTheme()
  const { lang, setLang, t } = useI18n()
  const [fp, setFp] = useState(feelPrefs)
  const setFeel = (k, v) => { setFeelPref(k, v); setFp(feelPrefs()); if (v) feel.success() }
  return (
    <>
    <Card data-testid="feel-settings">
      <CardHeader icon={Vibrate} title="Touch and sound" subtitle="Small vibrations and sounds on taps, success and errors (on this device)" />
      <div className="space-y-4 p-5">
        <Toggle checked={fp.haptics} label="Vibrate on taps" text="A light buzz on buttons, a double buzz when a result is ready, a strong one on errors (phone app)." onChange={(v) => setFeel('haptics', v)} />
        <Toggle checked={fp.sound} label="Sounds" text="A soft tone when a result is ready or something goes wrong." onChange={(v) => setFeel('sound', v)} />
      </div>
    </Card>
    <Card>
      <CardHeader icon={Languages} title="Language" subtitle="English or Hindi. Medical terms and some detailed pages stay in English." />
      <div className="grid gap-3 p-5 sm:grid-cols-2" role="radiogroup" aria-label="Language">
        {LANGUAGES.map(([v, l]) => (
          <button key={v} role="radio" aria-checked={lang === v} onClick={() => setLang(v)} className={`rounded-2xl border p-4 text-left text-sm font-medium text-ink transition ${lang === v ? 'border-brand-500 bg-accent-soft ring-1 ring-brand-500' : 'border-line hover:bg-subtle'}`}>{l}</button>
        ))}
      </div>
    </Card>
    <Card>
      <CardHeader icon={Palette} title="Appearance" subtitle="Choose how SkinFair looks on this device" />
      <div className="grid gap-3 p-5 sm:grid-cols-3" role="radiogroup" aria-label="Theme">
        {[['light', 'Light', Sun], ['dark', 'Dark', Moon], ['system', 'System', Laptop]].map(([v, l, Icon]) => (
          <button key={v} role="radio" aria-checked={mode === v} onClick={() => setMode(v)} className={`flex items-center gap-3 rounded-2xl border p-4 text-left transition ${mode === v ? 'border-brand-500 bg-accent-soft ring-1 ring-brand-500' : 'border-line hover:bg-subtle'}`}>
            <Icon className={`h-5 w-5 ${mode === v ? 'text-accent' : 'text-muted'}`} />
            <span className="text-sm font-medium text-ink">{t(l)}</span>
          </button>
        ))}
      </div>
      <div className="border-t border-line p-5">
        <p className="mb-3 text-sm font-semibold text-ink">{t('Style')}</p>
        <div className="grid gap-3 sm:grid-cols-2" role="radiogroup" aria-label="Style">
          {STYLES.map(([v, l, d]) => (
            <button key={v} role="radio" aria-checked={uiStyle === v} onClick={() => setUiStyle(v)}
              className={`flex items-center gap-3 rounded-2xl border p-3 text-left transition ${uiStyle === v ? 'border-brand-500 bg-accent-soft ring-1 ring-brand-500' : 'border-line hover:bg-subtle'}`}>
              <span aria-hidden="true" className={`relative h-14 w-20 flex-none overflow-hidden rounded-xl ${v === 'glass' ? 'bg-gradient-to-br from-brand-300 via-violet-300 to-sky-300' : 'bg-slate-200 dark:bg-slate-700'}`}>
                <span className={`absolute left-2 top-2 h-5 w-10 rounded-md ${v === 'glass' ? 'bg-white/55 shadow-[inset_0_1px_0_rgba(255,255,255,.9)]' : 'bg-white dark:bg-slate-500'}`} />
                <span className={`absolute bottom-2 right-2 h-6 w-12 rounded-md ${v === 'glass' ? 'bg-white/45 shadow-[inset_0_1px_0_rgba(255,255,255,.9)]' : 'bg-white dark:bg-slate-500'}`} />
              </span>
              <span className="min-w-0"><span className="block text-sm font-semibold text-ink">{t(l)}</span><span className="block text-xs text-muted">{t(d)}</span></span>
            </button>
          ))}
        </div>
      </div>
      <div className="border-t border-line p-5">
        <p className="mb-3 text-sm font-semibold text-ink">{t('Colour')}</p>
        <div className="flex flex-wrap gap-3" role="radiogroup" aria-label="Colour">
          {COLORS.map(([v, l, hex]) => (
            <button key={v} role="radio" aria-checked={color === v} aria-label={l} title={l} onClick={() => setColor(v)}
              className={`flex items-center gap-2 rounded-full border py-1.5 pl-1.5 pr-3.5 text-sm font-medium text-ink transition ${color === v ? 'border-brand-500 bg-accent-soft ring-1 ring-brand-500' : 'border-line hover:bg-subtle'}`}>
              <span className="h-6 w-6 rounded-full ring-2 ring-white dark:ring-black/30" style={{ background: hex }} />{t(l)}
            </button>
          ))}
        </div>
      </div>
    </Card>
    <DisplaySettings />
    <DateTimeSettings />
    </>
  )
}

function DisplaySettings() {
  const [, force] = useState(0)
  useEffect(() => onDisplayChange(() => force((n) => n + 1)), [])
  const z = getZoom()
  const w = getWeight()
  const pct = Math.round(z * 100)
  return (
    <Card>
      <CardHeader icon={ZoomIn} title="Zoom & text" subtitle={isDesktop ? 'Make everything bigger or smaller on this computer (also Ctrl + and Ctrl −)' : 'Make everything bigger or smaller on this device'} />
      <div className="space-y-5 p-5">
        <div>
          <div className="mb-2 flex items-center justify-between gap-3"><span className="text-sm font-semibold text-ink">Zoom</span>
            <span className="flex items-center gap-2"><span className="text-sm font-bold tabular-nums text-accent">{pct}%</span>
              <Button variant="ghost" size="sm" onClick={() => setZoom(1)} disabled={z === 1} aria-label="Back to 100%"><RotateCcw className="h-4 w-4" />Reset</Button></span></div>
          <div className="flex items-center gap-3">
            <Button variant="secondary" size="sm" aria-label="Zoom out" onClick={() => zoomBy(-1)} disabled={z <= ZOOM_MIN}><ZoomOut className="h-4 w-4" /></Button>
            <input type="range" min={ZOOM_MIN * 100} max={ZOOM_MAX * 100} step={5} value={pct} aria-label="Zoom level"
              onChange={(e) => setZoom(Number(e.target.value) / 100)} className="h-2 min-w-0 flex-1 cursor-pointer accent-[rgb(var(--accent))]" />
            <Button variant="secondary" size="sm" aria-label="Zoom in" onClick={() => zoomBy(1)} disabled={z >= ZOOM_MAX}><ZoomIn className="h-4 w-4" /></Button>
          </div>
        </div>
        <div>
          <p className="mb-2 text-sm font-semibold text-ink">Text</p>
          <div className="grid gap-3 sm:grid-cols-3" role="radiogroup" aria-label="Text weight">
            {WEIGHTS.map(([v, l, d], i) => (
              <button key={v} role="radio" aria-checked={w === v} onClick={() => setWeight(v)}
                className={`flex items-center gap-3 rounded-2xl border p-3 text-left transition ${w === v ? 'border-brand-500 bg-accent-soft ring-1 ring-brand-500' : 'border-line hover:bg-subtle'}`}>
                <span className="grid h-10 w-10 flex-none place-items-center rounded-xl bg-subtle text-lg text-ink" style={{ fontWeight: [420, 650, 800][i] }}>Aa</span>
                <span className="min-w-0"><span className="block text-sm font-semibold text-ink">{l}</span><span className="block text-xs text-muted">{d}</span></span>
              </button>
            ))}
          </div>
        </div>
      </div>
    </Card>
  )
}

function DateTimeSettings() {
  const s = useTimeSettings()
  const now = useNow(1)
  const zones = useMemo(() => timeZones(), [])
  const o = tzOptions(s)
  return (
    <Card>
      <CardHeader icon={Clock} title="Date & time" subtitle="How dates and times are shown everywhere in the app (on this device)" />
      <div className="space-y-4 p-5">
        <div className="rounded-2xl bg-subtle p-4 text-center">
          <p className="text-3xl font-extrabold tabular-nums text-ink">{now.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', ...(s.seconds ? { second: '2-digit' } : {}), ...o })}</p>
          <p className="text-sm text-muted">{now.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', ...o })} · {s.tz === 'auto' ? `${deviceTimeZone()} (this device)` : s.tz}</p>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <label><span className="label">Clock</span>
            <select className="input" value={s.hour12} onChange={(e) => setTimeSettings({ hour12: e.target.value })}>
              <option value="auto">Automatic (language)</option><option value="12">12-hour (2:30 PM)</option><option value="24">24-hour (14:30)</option>
            </select></label>
          <label><span className="label">Time zone</span>
            <select className="input" value={s.tz} onChange={(e) => setTimeSettings({ tz: e.target.value })}>
              <option value="auto">This device ({deviceTimeZone()})</option>
              {zones.map((z) => <option key={z} value={z}>{z.replace(/_/g, ' ')}</option>)}
            </select></label>
          <label><span className="label">Seconds</span>
            <select className="input" value={s.seconds ? 'on' : 'off'} onChange={(e) => setTimeSettings({ seconds: e.target.value === 'on' })}>
              <option value="on">Show seconds</option><option value="off">Hide seconds</option>
            </select></label>
        </div>
        <p className="text-xs text-muted">The time comes from this device's clock. If it is wrong, switch on automatic date and time in your computer's or phone's system settings.</p>
      </div>
    </Card>
  )
}

function Outbox() {
  const box = useAsync(() => adminApi.outbox(), [])
  const [sel, setSel] = useState(null)
  return (
    <Card>
      <CardHeader icon={Inbox} title="E-mail outbox" subtitle={box.data?.smtp_configured ? 'SMTP is configured: e-mails are delivered, not stored here.' : 'SMTP is not configured: e-mails are saved here instead of being sent.'} />
      {box.loading && <div className="p-5"><Skeleton className="h-32" /></div>}
      {box.error && <div className="p-5"><ErrorAlert message={box.error} onRetry={box.reload} /></div>}
      {box.data && !box.data.messages.length && <EmptyState icon={MailWarning} title="No e-mails yet" text="Verification, reset, alert and reminder e-mails will appear here." />}
      {box.data?.messages.length > 0 && (
        <div className="grid gap-0 lg:grid-cols-[minmax(0,320px)_minmax(0,1fr)]">
          <ul className="max-h-[520px] divide-y divide-line/70 overflow-y-auto border-r border-line/70">
            {box.data.messages.map((m) => (
              <li key={m.id}>
                <button onClick={() => setSel(m)} className={`w-full px-5 py-3 text-left hover:bg-subtle ${sel?.id === m.id ? 'bg-subtle' : ''}`}>
                  <p className="truncate text-sm font-medium text-ink">{m.subject}</p>
                  <p className="truncate text-xs text-muted">{m.to} · {timeAgo(m.created_at)}</p>
                </button>
              </li>
            ))}
          </ul>
          <div className="min-h-[360px] p-3">
            {sel ? <iframe title={`E-mail: ${sel.subject}`} src={adminApi.outboxUrl(sel.id)} sandbox="" className="h-[500px] w-full rounded-2xl bg-white ring-1 ring-line" />
              : <p className="p-6 text-sm text-muted">Select a message to preview it.</p>}
          </div>
        </div>
      )}
    </Card>
  )
}

function About() {
  const { access } = useAuth()
  const health = useAsync(() => metricsApi.health(), [])
  const [ds, setDs] = useState(null)
  useEffect(() => { if (isDesktop) desktop.getSettings().then(setDs).catch(() => {}) }, [])
  const h = health.data
  const rows = [
    ['App version', access.version || '—'],
    ...(ds ? [['Desktop app', `${ds.version} (${ds.platform})`]] : [['Running as', window.matchMedia?.('(display-mode: standalone)').matches ? 'Installed web app (PWA)' : 'Web browser']]),
    ['Model', h ? (h.ensemble ? `${h.ensemble.main} ensemble · ${h.ensemble.n_models} models` : 'single model') : '…'],
    ['Inference runtime', h?.runtime || '…'],
    ['Uncertainty check', h ? (h.uncertainty ? 'on' : 'off') : '…'],
    ['Server status', h?.status || '…'],
  ]
  return (
    <Card>
      <CardHeader icon={Info} title="About SkinFair" subtitle="Fair, explainable skin-lesion analysis. A decision-support tool, not a diagnosis." />
      <dl className="divide-y divide-line">
        {rows.map(([k, v]) => <div key={k} className="flex justify-between gap-4 px-5 py-3 text-sm"><dt className="text-muted">{k}</dt><dd className="text-right font-medium text-ink">{v}</dd></div>)}
      </dl>
      <p className="border-t border-line px-5 py-4 text-xs text-muted">Trained on HAM10000 dermoscopy images. Results must be reviewed by a qualified clinician.</p>
    </Card>
  )
}

function Desktop() {
  const toast = useToast()
  const [s, setS] = useState(null)
  const [pin, setPin] = useState('')
  const [newPin, setNewPin] = useState('')
  const [update, setUpdate] = useState(null)
  useEffect(() => { desktop.getSettings().then(setS); return desktop.onUpdate(setUpdate) }, [])
  if (!s) return <Skeleton className="h-64" />
  const save = async (patch, msg) => {
    const r = await desktop.setSettings({ ...patch, currentPin: pin })
    if (!r.ok) return toast.error('Not saved', r.error)
    setS(r.settings); setNewPin('')
    toast.success(msg || 'Saved', r.relaunch ? 'The app restarts now.' : undefined)
  }
  const k = s.kiosk
  return (
    <div className="space-y-6">
      <Card>
        <CardHeader icon={Monitor} title="Clinic / kiosk mode" subtitle="Full screen with no menu, for a shared clinic computer. Leaving it needs the PIN." action={<Badge tone={k.enabled ? 'green' : 'neutral'}>{k.enabled ? 'On' : 'Off'}</Badge>} />
        <div className="space-y-5 p-5">
          {k.hasPin && <label className="block max-w-xs"><span className="label">Current PIN (needed to change these settings)</span>
            <input type="password" inputMode="numeric" className="input" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 8))} /></label>}
          <div className="flex flex-wrap items-end gap-3">
            <label><span className="label">{k.hasPin ? 'New PIN' : 'Set a PIN (4–8 digits)'}</span>
              <input type="password" inputMode="numeric" className="input w-48" value={newPin} onChange={(e) => setNewPin(e.target.value.replace(/\D/g, '').slice(0, 8))} /></label>
            <Button variant="secondary" disabled={newPin.length < 4} onClick={() => save({ newPin }, 'PIN saved')}><KeyRound className="h-4 w-4" /> Save PIN</Button>
          </div>
          <Toggle checked={k.enabled} label="Kiosk mode" text="Opens full screen without a menu bar; the window cannot be closed without the PIN." onChange={(v) => save({ kiosk: { enabled: v } }, v ? 'Kiosk mode on' : 'Kiosk mode off')} />
          <Toggle checked={k.autostart} label="Start with the computer" text="Open SkinFair automatically after signing in to the computer." onChange={(v) => save({ kiosk: { autostart: v } })} />
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div><p className="text-sm font-medium text-ink">Lock when idle</p><p className="text-xs text-muted">Shows a PIN screen after this long without use.</p></div>
            <select className="input w-48" value={k.idleLockMinutes} disabled={!k.hasPin} onChange={(e) => save({ kiosk: { idleLockMinutes: Number(e.target.value) } })}>
              {[[0, 'Never'], [2, '2 minutes'], [5, '5 minutes'], [10, '10 minutes'], [15, '15 minutes'], [30, '30 minutes']].map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </div>
          <Toggle checked={s.closeToTray} label="Keep running in the tray" text="Closing the window hides it; quit from the tray icon." onChange={(v) => save({ closeToTray: v })} />
        </div>
      </Card>
      <RemoteCard s={s} save={save} />
      <LanCard s={s} save={save} />
      <Card>
        <CardHeader icon={Download} title="Updates" subtitle={`Installed version ${s.version}`} />
        <div className="space-y-4 p-5">
          <div className="rounded-2xl bg-subtle p-4">
            <p className="font-semibold text-ink">Install an update you downloaded</p>
            <p className="mt-1 text-sm text-muted">Choose the new SkinFair file (the AppImage, any one of its parts, or the Windows installer). The app checks every file against SHA256SUMS, joins the parts, installs it, points the menu at it and restarts. Nothing is downloaded from the internet.</p>
            <Button className="mt-3" onClick={() => desktop.installUpdateFile?.()} data-testid="install-update-file"><Download className="h-4 w-4" /> Install update…</Button>
          </div>
          <Toggle checked={s.updates.enabled} label="Check my update server automatically" text="Only when an update server is set below. Downloads in the background; installs when you restart." onChange={(v) => save({ updates: { ...s.updates, enabled: v } })} />
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex-1"><span className="label">Your own update server (optional; empty = updates only from files you choose)</span>
              <input className="input" placeholder="https://updates.my-clinic.example/skinfair" defaultValue={s.updates.url} onBlur={(e) => e.target.value !== s.updates.url && save({ updates: { ...s.updates, url: e.target.value } }, 'Update server saved')} /></label>
            {s.updates.url && <Button variant="secondary" onClick={async () => setUpdate(await desktop.checkUpdates())}>Check now</Button>}
            {update?.status === 'ready' && <Button onClick={() => desktop.installUpdate()}>Restart and install</Button>}
          </div>
          {update?.message && <p className="text-sm text-ink2">{update.message}</p>}
          <Button variant="ghost" size="sm" onClick={() => desktop.openLogs()}>Open log folder</Button>
        </div>
      </Card>
    </div>
  )
}

/** "Let my phone connect from anywhere": a Cloudflare Tunnel run by the desktop app (works on mobile data). */
/** ngrok with the owner's fixed domain: the address never changes, and the phone app knows it already. */
function NgrokBox({ r, save }) {
  const [domain, setDomain] = useState(r.ngrokDomain || '')
  const [tok, setTok] = useState('')
  const provider = r.provider || 'auto'
  return (
    <div className="space-y-3 rounded-2xl bg-subtle p-4 text-sm" data-testid="ngrok-box">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold text-ink">How to connect:</span>
        {[['auto', 'Automatic'], ['ngrok', 'ngrok (fixed address)'], ['cloudflare', 'Cloudflare']].map(([v, l]) => (
          <button key={v} type="button" onClick={() => save({ remote: { provider: v } }, `Internet link: ${l}`)}
            className={`rounded-full px-3 py-1 text-xs font-semibold ring-1 ring-inset ${provider === v ? 'bg-brand-600 text-white ring-brand-600' : 'bg-surface text-ink2 ring-line'}`}>{l}</button>
        ))}
      </div>
      <p className="text-ink2">Automatic uses ngrok with your fixed address when ngrok is installed on this computer ({r.ngrokInstalled ? 'it is' : 'it is not yet'}), else Cloudflare. The phone app connects to the fixed address by itself.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block"><span className="label">ngrok domain</span><input className="input font-mono" value={domain} onChange={(e) => setDomain(e.target.value)} placeholder="my-name.ngrok-free.dev" /></label>
        <label className="block"><span className="label">ngrok authtoken (optional {r.hasNgrokToken ? '· one is saved' : '· or run ngrok config add-authtoken'})</span><input type="password" autoComplete="off" className="input font-mono" value={tok} onChange={(e) => setTok(e.target.value)} /></label>
      </div>
      <Button size="sm" onClick={() => { save({ remote: { ngrokDomain: domain, ...(tok ? { ngrokToken: tok } : {}) } }, 'ngrok address saved'); setTok('') }} disabled={!domain}>Save ngrok address</Button>
    </div>
  )
}

function RemoteCard({ s, save }) {
  const [r, setR] = useState(s.remote || { enabled: false })
  const [adv, setAdv] = useState(false)
  const [token, setToken] = useState('')
  const [host, setHost] = useState(s.remote?.hostname || '')
  useEffect(() => { setR(s.remote || { enabled: false }) }, [s.remote])
  useEffect(() => desktop.onRemoteStatus?.(setR), [])
  // the QR code opens the download page (APK or web app); "#rc=" lets the installed app connect to this computer
  const qr = r.url ? `${r.url}/get-app${(r.channel || s.remote?.channel) ? `#rc=${r.channel || s.remote.channel}` : ''}` : ''
  const tone = { on: 'green', starting: 'amber', checking: 'amber', error: 'red', missing: 'red' }[r.state] || 'neutral'
  const label = { on: 'Online', starting: 'Connecting…', checking: 'Checking…', error: 'Not reachable', missing: 'Not installed' }[r.state] || 'Off'
  const retry = async () => { const x = await desktop.retryRemote?.(); if (x) setR(x) }
  return (
    <Card>
      <CardHeader icon={Globe2} title="Phone from anywhere (mobile data)" subtitle="An encrypted Cloudflare Tunnel gives this computer a secure https address, so the phone app works away from your Wi-Fi" action={<Badge tone={r.enabled ? tone : 'neutral'}>{r.enabled ? label : 'Off'}</Badge>} />
      <div className="space-y-5 p-5">
        <Toggle checked={!!s.publicApp} label="Go live for phones (no QR code)" text="Patients and staff just install the app and sign up or sign in: the app finds this clinic by itself over the internet link below. Switch the internet link on too." onChange={(v) => save({ publicApp: v }, v ? 'Phones find this clinic by themselves' : 'Phones need the QR code again')} />
        <Toggle checked={!!r.enabled} label="Let my phone connect from anywhere" text="Off by default. Anyone with the address still has to sign in (with a code if you switched that on), and sign-in attempts are rate-limited and locked after repeated failures. The app restarts." onChange={(v) => save({ remote: { enabled: v } }, v ? 'Connecting from anywhere is on' : 'Connecting from anywhere is off')} />
        <NgrokBox r={r} save={save} />
        {r.enabled && r.state === 'missing' && r.protocol === 'ngrok' && (
          <div className="rounded-2xl bg-amber-50 p-4 text-sm text-amber-900 ring-1 ring-amber-200 dark:bg-amber-500/10 dark:text-amber-200 dark:ring-amber-500/20">
            <p className="font-semibold">Install ngrok once, then press Check again:</p>
            <p className="mt-2">Arch / Manjaro: <code className="rounded bg-white/60 px-2 py-0.5 font-mono dark:bg-black/30">yay -S ngrok</code> (AUR), then <code className="rounded bg-white/60 px-2 py-0.5 font-mono dark:bg-black/30">ngrok config add-authtoken &lt;your token&gt;</code></p>
            <p className="mt-1">Windows / macOS / other Linux: download it from <b>ngrok.com/download</b>.</p>
          </div>
        )}
        {r.enabled && r.state === 'missing' && r.protocol !== 'ngrok' && (
          <div className="rounded-2xl bg-amber-50 p-4 text-sm text-amber-900 ring-1 ring-amber-200 dark:bg-amber-500/10 dark:text-amber-200 dark:ring-amber-500/20">
            <p className="font-semibold">Install Cloudflare's free tunnel program once, then restart SkinFair:</p>
            <p className="mt-2">Arch / Manjaro: <code className="rounded bg-white/60 px-2 py-0.5 font-mono dark:bg-black/30">sudo pacman -S cloudflared</code></p>
            <p className="mt-1">Ubuntu / Debian / Fedora / Windows / macOS: download it from <b>developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads</b>.</p>
          </div>
        )}
        {r.enabled && r.state === 'starting' && <p className="flex items-center gap-2 text-sm text-ink2"><Loader2 className="h-4 w-4 animate-spin" /> {r.protocol === 'ngrok' ? `Connecting to ngrok (${r.url})` : r.protocol?.startsWith('ssh') ? 'Cloudflare not reachable on this network: connecting through the backup link (ssh)' : `Connecting to Cloudflare${r.protocol && r.protocol !== 'auto' ? ` (${r.protocol === 'quic' ? 'UDP' : 'TCP'})` : ''}`}… {r.error}</p>}
        {r.enabled && r.state === 'checking' && <p className="flex items-center gap-2 text-sm text-ink2"><Loader2 className="h-4 w-4 animate-spin" /> Checking that <code className="font-mono">{r.url}</code> answers from the internet (up to a minute)…</p>}
        {r.enabled && r.state === 'error' && (
          <div className="space-y-3 rounded-2xl bg-red-50 p-4 text-sm text-red-900 ring-1 ring-red-200 dark:bg-red-500/10 dark:text-red-200 dark:ring-red-500/20">
            <p className="font-semibold">{r.error}</p>
            {r.detail && <p className="break-all font-mono text-xs opacity-80">{r.detail}</p>}
            <ul className="list-disc space-y-1 pl-5">
              <li>Try another network for this computer (for example your phone's hotspot) and press <b>Check again</b>.</li>
              <li>Some providers and office or college networks block Cloudflare tunnels (port 7844). A router or firewall setting may allow outgoing port 7844 (UDP and TCP).</li>
              <li>Always-on alternative: run SkinFair on a cloud server (docs/DEPLOY_WORLDWIDE.md).</li>
            </ul>
            <Button variant="secondary" onClick={retry}>Check again</Button>
          </div>
        )}
        {r.enabled && r.state === 'on' && r.url && (
          <div className="flex flex-wrap items-center gap-8">
            {qr && <QrCard value={qr} caption={r.url.replace(/^https?:\/\//, '')} copyText={r.url} title="Scan to get SkinFair" subtitle="Android app or web app · works anywhere" />}
            <div className="space-y-2 text-[15px]">
              <p className="font-semibold text-ink">Scan with the phone's camera to download the app, or scan it in the app to connect.</p>
              <p className="text-ink2">Address: <code className="break-all rounded-lg bg-subtle px-2 py-1 font-mono text-ink">{r.url}</code></p>
              {!r.hasToken && r.protocol !== 'ngrok' && <p className="text-xs text-muted">This free address changes when SkinFair restarts: scan the new code then. For an address that never changes, use a permanent tunnel below.</p>}
              <p className="text-xs text-muted">Keep this computer on, awake and online with SkinFair open.</p>
            </div>
          </div>
        )}
        <button type="button" onClick={() => setAdv((a) => !a)} className="text-sm font-semibold text-accent hover:underline">{adv ? 'Hide' : 'Permanent address (optional)'}</button>
        {adv && (
          <div className="space-y-3 rounded-2xl bg-subtle p-4 text-sm">
            <p className="text-ink2">In a free Cloudflare account with your own domain: Zero Trust → Networks → Tunnels → Create a tunnel (Cloudflared), add a public hostname pointing to <code className="font-mono">http://127.0.0.1:{s.lan?.port || 8787}</code>… then copy the tunnel token here. {r.hasToken && <b>A token is saved.</b>}</p>
            <label className="block"><span className="label">Public host name</span><input className="input" placeholder="skin.example.org" value={host} onChange={(e) => setHost(e.target.value)} /></label>
            <label className="block"><span className="label">Tunnel token {r.hasToken && '(leave empty to keep the saved one)'}</span><input type="password" className="input font-mono" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} /></label>
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => { save({ remote: { hostname: host, ...(token ? { token } : {}) } }, 'Permanent tunnel saved'); setToken('') }} disabled={!host}>Save</Button>
              {r.hasToken && <Button variant="ghost" onClick={() => save({ remote: { token: '', hostname: '' } }, 'Back to the free changing address')}>Remove token</Button>}
            </div>
          </div>
        )}
      </div>
    </Card>
  )
}

function LanCard({ s, save }) {
  const lan = s.lan || { enabled: false, addresses: [] }
  const addr = lan.addresses?.[0] ? `http://${lan.addresses[0]}:${lan.port}` : ''
  const qr = addr ? `${addr}/get-app${s.remote?.channel ? `#rc=${s.remote.channel}` : ''}` : ''
  return (
    <Card>
      <CardHeader icon={Smartphone} title="Phones on my Wi-Fi" subtitle="Use the SkinFair Android app with this computer: analysis, history and reports run here" action={<Badge tone={lan.enabled ? 'green' : 'neutral'}>{lan.enabled ? 'On' : 'Off'}</Badge>} />
      <div className="space-y-5 p-5">
        <Toggle checked={lan.enabled} label="Let phones on my Wi-Fi connect" text="Off by default. Only devices on the same home or clinic network can connect, and they still have to sign in. The app restarts." onChange={(v) => save({ lan: { enabled: v } }, v ? 'Phones can connect' : 'Phones can no longer connect')} />
        {lan.enabled && (addr ? (
          <div className="flex flex-wrap items-center gap-8">
            {qr && <QrCard value={qr} caption={addr.replace('http://', '')} copyText={addr} title="Scan to get SkinFair" subtitle="Android app or web app · same Wi-Fi" />}
            <div className="space-y-2 text-[15px]">
              <p className="font-semibold text-ink">Scan it with the phone's camera to download the Android app.</p>
              <p className="text-ink2">Already installed? In the app, tap “Scan the QR code” and scan the same code to connect.</p>
              <p className="text-ink2">Or type this address: <code className="rounded-lg bg-subtle px-2 py-1 font-mono text-ink">{addr.replace('http://', '')}</code></p>
              {lan.addresses.length > 1 && <p className="text-xs text-muted">Other addresses of this computer: {lan.addresses.slice(1).map((a) => `${a}:${lan.port}`).join(', ')}</p>}
              <p className="text-xs text-muted">Keep this computer awake and SkinFair open while you use the phone. If the phone cannot connect, allow port {lan.port} in the computer’s firewall.</p>
            </div>
          </div>
        ) : <p className="text-sm text-amber-700 dark:text-amber-300">This computer is not on a Wi-Fi or home network right now.</p>)}
      </div>
    </Card>
  )
}

function InstantAlerts() {
  const toast = useToast()
  const [on, setOn] = useState(instantAlertsOn())
  const change = async (v) => {
    setInstantAlerts(v); setOn(v)
    try { await startBackgroundCheck((await notificationApi.deviceToken()).token) } catch { /* applied at the next sign-in */ }
    toast.success(v ? 'Instant alerts on' : 'Instant alerts off', v ? 'Messages and alerts arrive at once, also with the app closed' : 'The phone checks about every 15 minutes instead')
  }
  return (
    <Card>
      <CardHeader icon={Bell} title="Instant alerts" subtitle="Messages, doctor replies and analyses the moment they happen, with the app closed" />
      <div className="space-y-2 p-5">
        <Toggle checked={on} label="Keep SkinFair connected" text="Works on Wi-Fi and mobile data, near or far. Android shows a small “Instant alerts are on” notification while it runs; you can hide it in the phone's notification settings. Off: the phone checks about every 15 minutes." onChange={change} />
      </div>
    </Card>
  )
}

/** The clinic's fixed internet address the phone falls back to when it looks for its server. */
export function FixedAddress() {
  const toast = useToast()
  const [addr, setAddr] = useState(() => homeServer())
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const save = async (value) => {
    setBusy(true); setErr('')
    const r = await setHomeServer(value)
    setBusy(false)
    if (!r.ok) return setErr(r.message)
    setAddr(r.url)
    toast.success('Fixed address saved', r.message)
  }
  return (
    <Card>
      <CardHeader icon={Globe2} title="Fixed internet address" subtitle="Where the phone looks for the clinic's server when it can't find it on the Wi-Fi" />
      <div className="space-y-3 p-5 text-[15px]">
        <label className="block"><span className="label">Address</span>
          <input className="input font-mono" value={addr} onChange={(e) => setAddr(e.target.value)} placeholder="https://my-clinic.example.com" aria-label="Fixed internet address" />
        </label>
        {err && <ErrorAlert title="Not saved" message={err} />}
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => save(addr)} disabled={busy}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}Test and save</Button>
          {addr !== ONLINE_SERVER && <Button variant="secondary" onClick={() => save('')} disabled={busy}>Use the built-in address</Button>}
        </div>
      </div>
    </Card>
  )
}

function Phone() {
  const toast = useToast()
  const { logout } = useAuth()
  const [bio, setBio] = useState(false)
  const [avail, setAvail] = useState(false)
  useEffect(() => { biometricEnabled().then(setBio); biometricAvailable().then(setAvail) }, [])
  const toggle = async (v) => {
    if (v && !(await unlockWithBiometric())) return toast.error('Not switched on', 'The fingerprint or screen lock check did not succeed')
    await setBiometric(v); setBio(v); toast.success(v ? 'App lock on' : 'App lock off')
  }
  const change = async () => {
    if (!window.confirm('Connect to a different SkinFair server? You will be signed out on this phone.')) return
    await logout(); await setServer(''); window.location.assign('/connect')
  }
  return (
    <div className="space-y-6">
      <Card>
        <CardHeader icon={Smartphone} title="This phone" subtitle="The app uses this SkinFair server for analysis, history and reports" />
        <div className="space-y-4 p-5 text-[15px]">
          <p className="text-ink2">Server: <code className="rounded-lg bg-subtle px-2 py-1 font-mono text-ink">{getServer() || 'not set'}</code></p>
          <Button variant="secondary" onClick={change}>Change server</Button>
        </div>
      </Card>
      <FixedAddress />
      <InstantAlerts />
      <Card>
        <CardHeader icon={Fingerprint} title="App lock" subtitle="Ask for your fingerprint, face or screen lock when the app opens" />
        <div className="p-5">
          {avail ? <Toggle checked={bio} label="Unlock with fingerprint" text="Also asked when you come back to the app after 30 seconds." onChange={toggle} />
            : <p className="text-sm text-muted">Set up a fingerprint or screen lock in the phone settings first.</p>}
        </div>
      </Card>
      <Card>
        <CardHeader icon={Info} title="Offline quick check" subtitle="A basic result without any connection (less accurate)" />
        <div className="p-5"><Button variant="secondary" onClick={() => window.location.assign('/quick-check')}>Open the offline quick check</Button></div>
      </Card>
    </div>
  )
}

const ENGINES = [
  ['auto', 'Automatic', 'The server AI (all models, heat map, saved results); this device when the server cannot be reached.'],
  ['device', 'On this device', 'Always check on this phone or computer: works with no connection, fewer models.'],
  ['server', 'Server only', 'Always use the server; nothing runs on this device.'],
]

/** 9.9: where the hair & scalp and wound checks run (the offline models are inside the Android and desktop apps). */
function EngineCard() {
  const [v, setV] = useState(getEngine())
  return (
    <Card data-testid="engine-card">
      <CardHeader icon={Cpu} title="Where the AI runs" subtitle="For the hair & scalp and wound checks. The offline models are built into the app." />
      <div className="grid gap-2 p-5 sm:grid-cols-3" role="radiogroup">
        {ENGINES.map(([k, t, d]) => (
          <button key={k} type="button" role="radio" aria-checked={v === k} onClick={() => { setEngine(k); setV(k) }} data-testid={`engine-${k}`}
            className={`rounded-2xl p-4 text-left ring-1 transition ${v === k ? 'bg-accent-soft ring-brand-500' : 'bg-subtle ring-line hover:ring-brand-300'}`}>
            <p className="text-sm font-bold text-ink">{t}</p>
            <p className="mt-1 text-xs text-muted">{d}</p>
          </button>
        ))}
      </div>
    </Card>
  )
}

export default function Settings() {
  const { user } = useAuth()
  const [params, setParams] = useSearchParams()
  const tabs = [['security', 'Security', ShieldCheck], ['notifications', 'Notifications', Bell],
    ['appearance', 'Appearance', Palette], ...(isDesktop ? [['desktop', 'Desktop', Monitor]] : []), ...(isNative ? [['phone', 'Phone', Smartphone]] : []), ...(['admin', 'super_admin'].includes(user?.role) ? [['outbox', 'E-mail outbox', Inbox]] : []), ['about', 'About', Info]]
  const tab = tabs.some(([v]) => v === params.get('tab')) ? params.get('tab') : 'security'
  useEffect(() => { window.scrollTo(0, 0) }, [tab])
  if (params.get('tab') === 'profile') return <Navigate to="/profile" replace />
  return (
    <div className="mx-auto max-w-4xl animate-fadein space-y-6">
      <PageHeader title="Settings" subtitle="Security and devices, notifications, appearance and the app." />
      <Tabs tabs={tabs} value={tab} onChange={(v) => setParams({ tab: v })} />
      {tab === 'security' && <Security />}
      {tab === 'notifications' && <Notifications />}
      {tab === 'appearance' && <Appearance />}
      {tab === 'outbox' && <Outbox />}
      {tab === 'desktop' && <Desktop />}
      {tab === 'phone' && <Phone />}
      {tab === 'about' && <About />}
    </div>
  )
}
