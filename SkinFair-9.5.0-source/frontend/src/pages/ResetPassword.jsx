import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { CheckCircle2, KeyRound, Loader2, ShieldAlert } from 'lucide-react'
import AuthShell, { Alert, AuthIcon, Field, inputCls, PasswordMeter, passwordScore, submitCls } from '../components/AuthShell'
import { authApi, errorMessage } from '../utils/api'

export default function ResetPassword() {
  const [params] = useSearchParams()
  const token = params.get('token') || ''
  const [state, setState] = useState('checking') // checking | ready | invalid | done
  const [message, setMessage] = useState('')
  const [pw, setPw] = useState({ password: '', confirm: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!token) { setState('invalid'); setMessage('This link is missing its token.'); return }
    authApi.validateReset(token).then(() => setState('ready')).catch((e) => { setState('invalid'); setMessage(errorMessage(e)) })
  }, [token])

  const submit = async (e) => {
    e.preventDefault()
    if (!passwordScore(pw.password).ok) return setError('Use at least 8 characters with letters and numbers.')
    if (pw.password !== pw.confirm) return setError('Passwords do not match.')
    setBusy(true); setError('')
    try { await authApi.resetPassword(token, pw.password); setState('done') } catch (err) { setError(errorMessage(err)) } finally { setBusy(false) }
  }

  return (
    <AuthShell>
      {state === 'checking' && <><AuthIcon icon={Loader2} /><h2 className="text-[28px] font-extrabold tracking-tight text-ink">Checking link…</h2></>}
      {state === 'invalid' && (
        <><AuthIcon icon={ShieldAlert} tone="red" /><h2 className="text-[28px] font-extrabold tracking-tight text-ink">Link not valid</h2>
          <p className="mt-2 text-sm text-muted">{message} Reset links work once and expire after 15 minutes.</p>
          <Link to="/forgot-password" className="mt-6 flex h-12 items-center justify-center rounded-full bg-brand-600 text-sm font-semibold text-white hover:bg-brand-700">Request a new link</Link></>
      )}
      {state === 'done' && (
        <><AuthIcon icon={CheckCircle2} /><h2 className="text-[28px] font-extrabold tracking-tight text-ink">Password updated</h2>
          <p className="mt-2 text-sm text-muted">For your security, every device was signed out. Sign in with your new password.</p>
          <Link to="/login" className="mt-6 flex h-12 items-center justify-center rounded-full bg-brand-600 text-sm font-semibold text-white hover:bg-brand-700">Sign in</Link></>
      )}
      {state === 'ready' && (
        <>
          <AuthIcon icon={KeyRound} />
          <h2 className="text-[28px] font-extrabold tracking-tight text-ink">Choose a new password</h2>
          <form onSubmit={submit} className="mt-8 space-y-5" noValidate>
            <Field label="New password" id="password">
              <input id="password" type="password" autoComplete="new-password" className={inputCls} value={pw.password} onChange={(e) => setPw({ ...pw, password: e.target.value })} />
              <PasswordMeter value={pw.password} />
            </Field>
            <Field label="Confirm new password" id="confirm">
              <input id="confirm" type="password" autoComplete="new-password" className={inputCls} value={pw.confirm} onChange={(e) => setPw({ ...pw, confirm: e.target.value })} />
            </Field>
            {error && <Alert>{error}</Alert>}
            <button type="submit" disabled={busy} className={submitCls}>{busy && <Loader2 className="h-4 w-4 animate-spin" />} Update password</button>
          </form>
        </>
      )}
    </AuthShell>
  )
}
