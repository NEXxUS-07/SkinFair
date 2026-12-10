import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Loader2, MailCheck, UserPlus } from 'lucide-react'
import AuthShell, { Alert, AuthIcon, Divider, Field, GoogleButton, inputCls, PasswordMeter, passwordScore, submitCls } from '../components/AuthShell'
import { isNative } from '../utils/native'
import { googleNativeSignIn } from '../utils/googleNative'
import { useAuth } from '../context/AuthContext'
import { authApi, errorMessage } from '../utils/api'

export function CheckInbox({ email, delivery }) {
  const [sent, setSent] = useState(false)
  return (
    <>
      <AuthIcon icon={MailCheck} />
      <h2 className="text-[28px] font-extrabold tracking-tight text-ink">Check your inbox</h2>
      <p className="mt-2 text-sm leading-relaxed text-muted">
        We sent a verification link to <b className="text-ink">{email}</b>. Open it to activate your account; it is valid for 24 hours.
      </p>
      {delivery === 'outbox' && (
        <div className="mt-5"><Alert tone="amber">E-mail is not configured on this server yet, so messages are saved to the local outbox. An admin can open them under <b>Settings → E-mail outbox</b>, or set SMTP in <code>.env</code>.</Alert></div>
      )}
      <button type="button" disabled={sent} onClick={() => authApi.resendVerification(email).finally(() => setSent(true))}
        className="mt-6 flex h-12 w-full items-center justify-center rounded-full bg-surface text-sm font-semibold text-ink ring-1 ring-line hover:bg-subtle disabled:opacity-60">
        {sent ? 'Sent again. Check your spam folder too.' : 'Resend the e-mail'}
      </button>
      <p className="mt-8 text-center text-sm text-muted"><Link to="/login" className="font-semibold text-accent hover:underline">Back to sign in</Link></p>
    </>
  )
}

export default function Register() {
  const { register, setUser } = useAuth()
  const nav = useNavigate()
  const [gBusy, setGBusy] = useState(false)
  const [f, setF] = useState({ full_name: '', email: '', role: 'patient', password: '', confirm: '' })
  // a brand-new installation starts with "Create the first account" on the sign-in page
  useEffect(() => { authApi.providers().then((p) => { if (p.setup_required) nav('/login', { replace: true }) }).catch(() => {}) }, [nav])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState(null)
  const [providers, setProviders] = useState({})
  useEffect(() => { authApi.providers().then(setProviders).catch(() => {}) }, [])
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value })

  const errors = {
    full_name: f.full_name && f.full_name.trim().length < 2 ? 'Enter your full name' : '',
    email: f.email && !/^\S+@\S+\.\S+$/.test(f.email) ? 'Enter a valid email' : '',
    password: f.password && !passwordScore(f.password).ok ? 'At least 8 characters with letters and numbers' : '',
    confirm: f.confirm && f.confirm !== f.password ? 'Passwords do not match' : '',
  }
  const valid = f.full_name && f.email && f.password && f.confirm && !Object.values(errors).some(Boolean)

  const submit = async (e) => {
    e.preventDefault()
    if (!valid) return setError('Please complete all fields correctly.')
    setBusy(true)
    setError('')
    try {
      const res = await register({ full_name: f.full_name, email: f.email, role: f.role, password: f.password })
      if (res.verification_required) setDone(res.email)
      else nav('/', { replace: true })
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  if (done) return <AuthShell><CheckInbox email={done} delivery={providers.email_delivery} /></AuthShell>

  return (
    <AuthShell>
      <h2 className="text-[28px] font-extrabold tracking-tight text-ink">Create your account</h2>
      <p className="mt-1.5 text-sm text-muted">Check your skin, keep your results and talk to your clinic. We will e-mail you a link to verify your address.</p>
      {(isNative ? (providers.google_app_client_id || providers.google_app_browser) : providers.google) && (
        <div className="mt-8">
          {isNative ? <GoogleButton busy={gBusy} onClick={async () => {
            setError(''); setGBusy(true)
            try { const res = await googleNativeSignIn(providers.google_app_client_id, { browser: !!providers.google_app_browser }); if (res?.user) { setUser(res.user); nav('/', { replace: true }) } else nav('/login') }
            catch (err) { if (!/cancel/i.test(String(err?.message))) setError(errorMessage(err)) } finally { setGBusy(false) }
          }} /> : <GoogleButton href={authApi.googleUrl()} />}
          <p className="mt-2 text-center text-xs text-muted">A Google sign-up is a patient account.</p>
          <Divider />
        </div>
      )}
      <form onSubmit={submit} className={`${providers.google ? '' : 'mt-8'} space-y-4`} noValidate>
        <Field label="Full name" error={errors.full_name} id="name">
          <input id="name" className={inputCls} value={f.full_name} onChange={set('full_name')} placeholder="Your full name" autoComplete="name" aria-invalid={!!errors.full_name} />
        </Field>
        <Field label="E-mail" error={errors.email} id="email">
          <input id="email" type="email" className={inputCls} value={f.email} onChange={set('email')} placeholder="you@example.com" autoComplete="email" aria-invalid={!!errors.email} />
        </Field>
        <fieldset>
          <legend className="label">Account</legend>
          <div className="grid grid-cols-3 gap-2">
            {[['patient', 'Patient'], ['clinician', 'Clinician'], ['researcher', 'Researcher']].map(([r, l]) => (
              <button type="button" key={r} onClick={() => setF({ ...f, role: r })} aria-pressed={f.role === r}
                className={`h-11 rounded-full text-sm font-semibold ring-1 ring-inset transition ${f.role === r ? 'bg-accent-soft text-accent ring-brand-500' : 'bg-surface text-ink2 ring-line hover:bg-subtle'}`}>
                {l}
              </button>
            ))}
          </div>
          <p className="mt-1.5 text-xs text-muted">{f.role === 'patient' ? 'Most people choose Patient.' : `You start as a patient. Your ${f.role} account is turned on after the clinic's administrator approves it.`}</p>
        </fieldset>
        <Field label="Password" error={errors.password} id="password">
          <input id="password" type="password" className={inputCls} value={f.password} onChange={set('password')} autoComplete="new-password" aria-invalid={!!errors.password} />
          <PasswordMeter value={f.password} />
        </Field>
        <Field label="Confirm password" error={errors.confirm} id="confirm">
          <input id="confirm" type="password" className={inputCls} value={f.confirm} onChange={set('confirm')} autoComplete="new-password" aria-invalid={!!errors.confirm} />
        </Field>
        {error && <Alert>{error}</Alert>}
        <button type="submit" disabled={busy} className={submitCls}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <UserPlus className="h-4 w-4" />} Create account
        </button>
      </form>
      <p className="mt-8 text-center text-sm text-muted">
        Already have an account? <Link to="/login" className="font-semibold text-accent hover:underline">Sign in</Link>
      </p>
    </AuthShell>
  )
}
