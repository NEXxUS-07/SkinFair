import { useEffect, useState } from 'react'
import { LANGUAGES, useI18n, useT } from '../i18n'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { Eye, EyeOff, Fingerprint, KeyRound, Loader2, LogIn, Mail, MailCheck, ScanLine, Server, ShieldCheck, Sparkles } from 'lucide-react'
import { getServer, isNative } from '../utils/native'
import { googleNativeSignIn } from '../utils/googleNative'
import AuthShell, { Alert, AuthIcon, Divider, Field, GoogleButton, inputCls, PasswordMeter, passwordScore, submitCls } from '../components/AuthShell'
import { useAuth } from '../context/AuthContext'
import { authApi, errorCode, errorMessage, passkeyApi } from '../utils/api'
import { getPasskey, passkeyError, passkeysSupported } from '../utils/webauthn'

const OAUTH_ERRORS = {
  google_failed: 'Google sign-in did not complete. Please try again.',
  google_email_unverified: 'Your Google e-mail address is not verified.',
  google_not_configured: 'Google sign-in is not set up on this server.',
  account_disabled: 'This account has been disabled.',
}

function useCountdown(initial) {
  const [left, setLeft] = useState(initial)
  useEffect(() => {
    if (left <= 0) return undefined
    const t = setTimeout(() => setLeft((l) => l - 1), 1000)
    return () => clearTimeout(t)
  }, [left])
  return [left, setLeft]
}

const MODE_TEXT = {
  totp: ['Authentication code', 'Open your authenticator app and enter the 6-digit code for SkinFair.'],
  email: ['Code from your e-mail', null],
  recovery_code: ['Recovery code', 'Enter one of the recovery codes you saved when you turned on two-step verification.'],
}

function MfaStep({ challenge, onDone, onCancel }) {
  const t = useT()
  const { verify2fa } = useAuth()
  const token = challenge.mfa_token
  const methods = challenge.methods?.length ? challenge.methods : ['totp', 'recovery_code']
  const [mode, setMode] = useState(methods[0])
  const [code, setCode] = useState('')
  const [trust, setTrust] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [sent, setSent] = useState(!!challenge.email_sent)
  const [hint, setHint] = useState(challenge.email_hint)
  const [wait, setWait] = useCountdown(challenge.email_sent || challenge.resend_in ? (challenge.resend_in || 60) : 0)

  const sendCode = async () => {
    setError('')
    try {
      const d = await authApi.sendEmailCode(token)
      setSent(true); setHint(d.email_hint); setWait(d.resend_in || 60)
    } catch (err) {
      const retry = Number(err?.response?.headers?.['retry-after'])
      if (retry) setWait(retry)
      setError(errorMessage(err))
      if (errorCode(err) === 'mfa_expired') setTimeout(onCancel, 2500)
    }
  }
  const submit = async (e) => {
    e.preventDefault()
    if (!code.trim()) return
    setBusy(true); setError('')
    try {
      await verify2fa({ ...(token !== 'cookie' ? { mfa_token: token } : {}), ...(mode === 'recovery_code' ? { recovery_code: code } : { code }), trust_device: trust })
      onDone()
    } catch (err) {
      setError(errorMessage(err))
      if (errorCode(err) === 'code_cancelled' || errorCode(err) === 'code_expired') setCode('')
      if (['mfa_expired', 'account_locked'].includes(errorCode(err))) setTimeout(onCancel, 2500)
    } finally { setBusy(false) }
  }
  const switchTo = (m) => { setMode(m); setCode(''); setError('') }
  const [label, help] = MODE_TEXT[mode]
  const numeric = mode !== 'recovery_code'

  return (
    <>
      <AuthIcon icon={mode === 'recovery_code' ? KeyRound : mode === 'email' ? Mail : ShieldCheck} />
      <h2 className="text-[28px] font-extrabold tracking-tight text-ink">{t('Two-step verification')}</h2>
      <p className="mt-1.5 text-sm text-muted">
        {mode === 'email'
          ? (sent ? <>We sent a 6-digit code to <b className="text-ink">{hint}</b>. It is valid for 10 minutes.</> : 'We will e-mail you a 6-digit code.')
          : help}
      </p>
      {mode === 'email' && !sent && (
        <button type="button" onClick={sendCode} className={`${submitCls} mt-6`}><Mail className="h-4 w-4" /> E-mail me a code</button>
      )}
      {(mode !== 'email' || sent) && (
        <form onSubmit={submit} className="mt-8 space-y-5" noValidate>
          <Field label={t(label)} id="otp">
            <input id="otp" autoFocus className={`${inputCls} text-center font-mono text-lg tracking-[.4em]`} value={code}
              onChange={(e) => setCode(numeric ? e.target.value.replace(/\D/g, '').slice(0, 6) : e.target.value)}
              inputMode={numeric ? 'numeric' : 'text'} autoComplete="one-time-code" placeholder={numeric ? '123456' : 'xxxxxx-xxxxxx'} />
          </Field>
          <label className="flex cursor-pointer items-center gap-2.5 text-sm text-ink2">
            <input type="checkbox" checked={trust} onChange={(e) => setTrust(e.target.checked)} className="h-4 w-4 rounded border-line accent-brand-600" />
            Trust this device for 30 days
          </label>
          {error && <Alert tone={errorCodeTone(error)}>{error}</Alert>}
          <button type="submit" disabled={busy || (numeric && code.length !== 6)} className={submitCls}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />} {t('Verify and sign in')}
          </button>
          {mode === 'email' && (
            <p className="text-center text-sm text-muted">
              Didn&apos;t get it? Check spam, or{' '}
              <button type="button" disabled={wait > 0} onClick={sendCode} className="font-medium text-accent hover:underline disabled:cursor-not-allowed disabled:text-muted disabled:no-underline">
                {wait > 0 ? `send a new code in ${wait}s` : 'send a new code'}
              </button>
            </p>
          )}
        </form>
      )}
      {mode === 'email' && !sent && error && <div className="mt-4"><Alert tone="red">{error}</Alert></div>}
      <div className="mt-6 flex flex-wrap items-center justify-between gap-3 text-sm">
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          {methods.filter((m) => m !== mode).map((m) => (
            <button key={m} type="button" onClick={() => switchTo(m)} className="font-medium text-accent hover:underline">
              {t({ totp: 'Use the authenticator app', email: 'E-mail me a code instead', recovery_code: 'Use a recovery code' }[m])}
            </button>
          ))}
        </div>
        <button type="button" onClick={onCancel} className="text-muted hover:text-ink">{t('Cancel')}</button>
      </div>
      <p className="mt-6 text-xs text-muted">Can&apos;t use any of these? Ask an administrator to reset two-step verification for your account.</p>
    </>
  )
}
function LanguageSwitch() {
  const { lang, setLang } = useI18n()
  return (
    <div className="mt-6 flex justify-center gap-1 text-xs" role="group" aria-label="Language">
      {LANGUAGES.map(([k, l]) => <button key={k} type="button" onClick={() => setLang(k)} aria-pressed={lang === k} className={`rounded-full px-3 py-1 ${lang === k ? 'bg-accent-soft font-semibold text-accent' : 'text-muted hover:text-ink'}`}>{l}</button>)}
    </div>
  )
}
const REMEMBER_KEY = 'skinfair_email'
function readRemembered() { try { return localStorage.getItem(REMEMBER_KEY) || '' } catch { return '' } }
function writeRemembered(v) { try { if (v) localStorage.setItem(REMEMBER_KEY, v); else localStorage.removeItem(REMEMBER_KEY) } catch { /* private mode */ } }

/** Brand-new installation: create the first account (it becomes the super admin). */
function FirstAccount() {
  const { setUser } = useAuth()
  const nav = useNavigate()
  const [f, setF] = useState({ full_name: '', email: '', password: '', confirm: '' })
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const pw = passwordScore(f.password)
  const submit = async (e) => {
    e.preventDefault(); setError('')
    if (f.full_name.trim().length < 2) return setError('Please enter your name.')
    if (!/^\S+@\S+\.\S+$/.test(f.email)) return setError('Please enter a valid e-mail address.')
    if (!pw.ok) return setError('Use at least 8 characters with letters and numbers.')
    if (f.password !== f.confirm) return setError('The two passwords do not match.')
    setBusy(true)
    try {
      const d = await authApi.setup({ full_name: f.full_name.trim(), email: f.email.trim(), password: f.password })
      writeRemembered(f.email.trim().toLowerCase())
      setUser(d.user); nav('/', { replace: true })
    } catch (err) { setError(errorMessage(err)) } finally { setBusy(false) }
  }
  return (
    <>
      <AuthIcon icon={Sparkles} />
      <h2 className="text-[28px] font-extrabold tracking-tight text-ink">Welcome to SkinFair</h2>
      <p className="mt-1.5 text-[15px] text-muted">Create the first account. It manages this installation (super admin): you can add other people later.</p>
      <form onSubmit={submit} name="setup" className="mt-8 space-y-5" noValidate>
        <Field label="Your name" id="full_name"><input id="full_name" autoComplete="name" className={inputCls} placeholder="Dr. Priya Sharma" value={f.full_name} onChange={(e) => setF({ ...f, full_name: e.target.value })} /></Field>
        <Field label="E-mail address" id="email"><input id="email" name="email" type="email" autoComplete="username" className={inputCls} placeholder="you@clinic.org" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
        <Field label="Password" id="password">
          <div className="relative">
            <input id="password" name="new-password" type={show ? 'text' : 'password'} autoComplete="new-password" className={`${inputCls} pr-14`} value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />
            <button type="button" onClick={() => setShow((v) => !v)} aria-label={show ? 'Hide password' : 'Show password'} className="absolute inset-y-0 right-0 flex items-center px-5 text-muted hover:text-ink2">{show ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}</button>
          </div>
          <PasswordMeter value={f.password} />
        </Field>
        <Field label="Confirm password" id="confirm"><input id="confirm" type={show ? 'text' : 'password'} autoComplete="new-password" className={inputCls} value={f.confirm} onChange={(e) => setF({ ...f, confirm: e.target.value })} /></Field>
        {error && <Alert>{error}</Alert>}
        <button type="submit" disabled={busy} className={submitCls}>{busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <Sparkles className="h-5 w-5" />} Create account and start</button>
      </form>
    </>
  )
}

const errorCodeTone = (m) => (/locked/i.test(m) ? 'amber' : 'red')

export default function Login() {
  const t = useT()
  const { login, setUser } = useAuth()
  const nav = useNavigate()
  const loc = useLocation()
  const [params] = useSearchParams()
  const [form, setForm] = useState({ email: '', password: '' })
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(OAUTH_ERRORS[params.get('error')] || '')
  const [code, setCode] = useState('')
  const [resent, setResent] = useState(false)
  const [providers, setProviders] = useState({})
  const [mfa, setMfa] = useState(params.get('mfa') === '1' ? { mfa_token: 'cookie', methods: (params.get('methods') || '').split(',').filter(Boolean) } : null)
  const done = () => nav(loc.state?.from?.pathname || '/', { replace: true })

  useEffect(() => { authApi.providers().then(setProviders).catch(() => {}) }, [])
  // "Remember my e-mail": only the e-mail address is kept on this device (never the password); the browser's or
  // phone's password manager can fill the password, and a session stays signed in for 14 days
  useEffect(() => {
    const saved = readRemembered()
    if (saved) { setForm((f) => ({ ...f, email: f.email || saved })); setTimeout(() => document.getElementById('password')?.focus(), 50) }
  }, [])
  const [remember, setRemember] = useState(true)

  const submit = async (e, creds = form) => {
    e?.preventDefault()
    setError(''); setCode(''); setResent(false)
    if (!creds.email || !creds.password) return setError('Please enter your email and password.')
    setBusy(true)
    try {
      const res = await login(creds.email, creds.password)
      writeRemembered(remember ? creds.email.trim().toLowerCase() : '')
      if (res?.mfa_required) setMfa(res)
      else done()
    } catch (err) {
      setError(errorMessage(err))
      setCode(errorCode(err))
    } finally {
      setBusy(false)
    }
  }
  // phone app: Google's own account picker (works whatever the clinic computer's address is)
  const [gBusy, setGBusy] = useState(false)
  const googleApp = async () => {
    setError(''); setGBusy(true)
    try {
      const res = await googleNativeSignIn(providers.google_app_client_id, { browser: !!providers.google_app_browser })
      if (res?.mfa_required) setMfa(res)
      else { setUser(res.user); done() }
    } catch (err) {
      const m = errorMessage(err)
      if (!/cancel/i.test(String(err?.message || m))) setError(m)
    } finally { setGBusy(false) }
  }
  const passkey = async () => {
    setError(''); setBusy(true)
    try {
      const d = await passkeyApi.loginVerify(await getPasskey(await passkeyApi.loginOptions()))
      setUser(d.user); done()
    } catch (err) { setError(passkeyError(err) || errorMessage(err)) } finally { setBusy(false) }
  }
  const resend = async () => {
    await authApi.resendVerification(form.email).catch(() => {})
    setResent(true)
  }

  const showGoogle = isNative ? !!(providers.google_app_client_id || providers.google_app_browser) : !!providers.google
  if (providers.setup_required) return <AuthShell><FirstAccount /></AuthShell>
  if (mfa) return <AuthShell><MfaStep challenge={mfa} onDone={done} onCancel={() => { setMfa(null); setForm((f) => ({ ...f, password: '' })) }} /></AuthShell>

  return (
    <AuthShell>
      <h2 className="text-[28px] font-extrabold tracking-tight text-ink">{t('Welcome back')}</h2>
      <p className="mt-1.5 text-[15px] text-muted">{t('Sign in to see your results and talk to your clinic.')}</p>

      {isNative && (
        <div className="mt-4 flex items-center justify-between gap-2 rounded-2xl bg-subtle/70 px-3.5 py-2.5 text-xs">
          <span className="flex min-w-0 items-center gap-2 text-muted"><Server className="h-4 w-4 flex-none text-accent" /><span className="truncate">{t('Clinic')}: {getServer().replace(/^https?:\/\//, '') || t('not connected')}</span></span>
          <Link to="/connect?manual=1" className="inline-flex flex-none items-center gap-1 rounded-full bg-surface px-3 py-1.5 font-bold text-ink ring-1 ring-line"><ScanLine className="h-3.5 w-3.5" /> {t('Scan / change')}</Link>
        </div>
      )}
      {showGoogle && <div className="mt-6">{isNative ? <GoogleButton onClick={googleApp} busy={gBusy} /> : <GoogleButton href={authApi.googleUrl()} />}<Divider /></div>}

      <form onSubmit={submit} name="signin" className={`${showGoogle ? '' : 'mt-8'} space-y-5`} noValidate>
        <Field label={t('Email address')} id="email">
          <input id="email" name="email" type="email" autoComplete="username" className={inputCls} placeholder="you@example.com" required
            value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
        </Field>
        <Field label={t('Password')} id="password">
          <div className="relative">
            <input id="password" name="password" type={show ? 'text' : 'password'} autoComplete="current-password" className={`${inputCls} pr-14`} required
              placeholder="••••••••" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
            <button type="button" onClick={() => setShow((s) => !s)} aria-label={show ? 'Hide password' : 'Show password'}
              className="absolute inset-y-0 right-0 flex items-center px-5 text-muted hover:text-ink2">
              {show ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
            </button>
          </div>
        </Field>
        <div className="-mt-1 flex items-center justify-between gap-3">
          <label className="flex cursor-pointer items-center gap-2.5 text-[15px] text-ink2">
            <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} className="h-5 w-5 rounded accent-brand-600" />
            {t('Remember my e-mail')}
          </label>
          <Link to="/forgot-password" state={{ email: form.email }} className="text-[15px] font-semibold text-accent hover:underline">{t('Forgot password?')}</Link>
        </div>
        {error && (
          <Alert tone={code === 'account_locked' ? 'amber' : 'red'}>
            {error}
            {code === 'email_not_verified' && (resent
              ? <p className="mt-1 flex items-center gap-1.5 font-medium"><MailCheck className="h-4 w-4" /> A new link is on its way.</p>
              : <button type="button" onClick={resend} className="mt-1 block font-semibold underline">Resend verification e-mail</button>)}
            {code === 'account_locked' && <Link to="/forgot-password" className="mt-1 block font-semibold underline">Reset your password</Link>}
          </Alert>
        )}
        <button type="submit" disabled={busy} className={submitCls}>
          {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <LogIn className="h-5 w-5" />} {t('Sign in')}
        </button>
      </form>
      {passkeysSupported() && (
        <button type="button" onClick={passkey} disabled={busy} className="mt-3 inline-flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-surface text-base font-semibold text-ink ring-1 ring-line hover:bg-subtle">
          <Fingerprint className="h-5 w-5" /> {t('Sign in with a passkey')}
        </button>
      )}

      <LanguageSwitch />
      <p className="mt-6 text-center text-sm text-muted">
        New to SkinFair?{' '}
        <Link to="/register" className="font-semibold text-accent hover:underline">{t('Create an account')}</Link>
      </p>
    </AuthShell>
  )
}
