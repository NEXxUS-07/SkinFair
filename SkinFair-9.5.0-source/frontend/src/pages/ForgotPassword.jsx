import { useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { CheckCircle2, KeyRound, Loader2, MailCheck } from 'lucide-react'
import AuthShell, { Alert, AuthIcon, Field, PasswordMeter, inputCls, submitCls } from '../components/AuthShell'
import { authApi, errorMessage } from '../utils/api'

export default function ForgotPassword() {
  const loc = useLocation()
  const [email, setEmail] = useState(loc.state?.email || '')
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState(false)
  const [error, setError] = useState('')
  const [form, setForm] = useState({ code: '', password: '', confirm: '' })
  const [done, setDone] = useState(false)
  const nav = useNavigate()

  const reset = async (e) => {
    e.preventDefault()
    if (!/^\d{6}$/.test(form.code.trim())) return setError('Enter the 6-digit code from the e-mail.')
    if (form.password.length < 8) return setError('The new password needs at least 8 characters.')
    if (form.password !== form.confirm) return setError('The two passwords do not match.')
    setBusy(true); setError('')
    try { await authApi.resetPasswordWithCode(email, form.code.trim(), form.password); setDone(true) } catch (err) { setError(errorMessage(err)) } finally { setBusy(false) }
  }

  const submit = async (e) => {
    e.preventDefault()
    if (!/^\S+@\S+\.\S+$/.test(email)) return setError('Enter the e-mail address you signed up with.')
    setBusy(true); setError('')
    try { await authApi.forgotPassword(email); setSent(true) } catch (err) { setError(errorMessage(err)) } finally { setBusy(false) }
  }

  return (
    <AuthShell>
      {done ? (
        <>
          <AuthIcon icon={CheckCircle2} />
          <h2 className="text-[28px] font-extrabold tracking-tight text-ink">Password updated</h2>
          <p className="mt-2 text-sm text-muted">Sign in with your new password.</p>
          <button onClick={() => nav('/login', { state: { email } })} className={`${submitCls} mt-6`}>Go to sign in</button>
        </>
      ) : sent ? (
        <>
          <AuthIcon icon={MailCheck} />
          <h2 className="text-[28px] font-extrabold tracking-tight text-ink">Enter the code</h2>
          <p className="mt-2 text-sm leading-relaxed text-muted">If an account exists for <b className="text-ink">{email}</b>, we e-mailed a <b>6-digit code</b>. It works once and expires in <b>15 minutes</b>.</p>
          <form onSubmit={reset} className="mt-6 space-y-5" noValidate>
            <Field label="Code from the e-mail" id="code">
              <input id="code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} className={`${inputCls} text-center font-mono tracking-[0.5em]`} placeholder="123456"
                value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value.replace(/\D/g, '') })} />
            </Field>
            <Field label="New password" id="password">
              <input id="password" type="password" autoComplete="new-password" className={inputCls} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
              <PasswordMeter value={form.password} />
            </Field>
            <Field label="Confirm new password" id="confirm">
              <input id="confirm" type="password" autoComplete="new-password" className={inputCls} value={form.confirm} onChange={(e) => setForm({ ...form, confirm: e.target.value })} />
            </Field>
            {error && <Alert>{error}</Alert>}
            <button type="submit" disabled={busy} className={submitCls}>{busy && <Loader2 className="h-4 w-4 animate-spin" />} Update password</button>
          </form>
          <button onClick={() => { setSent(false); setError('') }} className="mt-4 flex h-12 w-full items-center justify-center rounded-full bg-surface text-sm font-semibold text-ink ring-1 ring-line hover:bg-subtle">Send a new code / use a different e-mail</button>
        </>
      ) : (
        <>
          <AuthIcon icon={KeyRound} />
          <h2 className="text-[28px] font-extrabold tracking-tight text-ink">Forgot your password?</h2>
          <p className="mt-1.5 text-sm text-muted">Enter your e-mail and we will send you a 6-digit code.</p>
          <form onSubmit={submit} className="mt-8 space-y-5" noValidate>
            <Field label="Email address" id="email">
              <input id="email" type="email" autoComplete="email" className={inputCls} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@hospital.org" />
            </Field>
            {error && <Alert>{error}</Alert>}
            <button type="submit" disabled={busy} className={submitCls}>{busy && <Loader2 className="h-4 w-4 animate-spin" />} Send code</button>
          </form>
        </>
      )}
      <p className="mt-8 text-center text-sm text-muted"><Link to="/login" className="font-semibold text-accent hover:underline">Back to sign in</Link></p>
    </AuthShell>
  )
}
