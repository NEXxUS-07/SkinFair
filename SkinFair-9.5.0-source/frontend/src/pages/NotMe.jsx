import { useState } from 'react'
import { useSearchParams, Link } from 'react-router-dom'
import { ShieldAlert, ShieldCheck } from 'lucide-react'
import AuthShell from '../components/AuthShell'
import api, { errorMessage } from '../utils/api'

/** "This wasn't me" from the new-country sign-in e-mail: sign out everywhere and get a password-reset e-mail. */
export default function NotMe() {
  const [params] = useSearchParams()
  const [state, setState] = useState('ask')   // ask | busy | done | error
  const [msg, setMsg] = useState('')
  const go = async () => {
    setState('busy')
    try { const r = (await api.post('/auth/not-me', { token: params.get('t') || '' })).data; setMsg(`${r.signed_out} device(s) signed out.`); setState('done') } catch (e) { setMsg(errorMessage(e)); setState('error') }
  }
  return (
    <AuthShell>
      <span className="flex h-14 w-14 items-center justify-center rounded-3xl bg-red-50 text-red-600">{state === 'done' ? <ShieldCheck className="h-7 w-7" /> : <ShieldAlert className="h-7 w-7" />}</span>
      {state === 'done' ? (
        <>
          <h2 className="mt-4 text-[28px] font-extrabold tracking-tight text-ink">Your account is safe again</h2>
          <p className="mt-2 text-muted">{msg} We sent you an e-mail to set a new password. Use a password you do not use anywhere else, and consider turning on two-step sign-in.</p>
          <Link to="/forgot-password" className="mt-6 inline-block font-semibold text-accent">Set a new password now →</Link>
        </>
      ) : (
        <>
          <h2 className="mt-4 text-[28px] font-extrabold tracking-tight text-ink">This wasn't me</h2>
          <p className="mt-2 text-muted">We will sign your account out on every device and send you an e-mail to choose a new password.</p>
          {state === 'error' && <p className="mt-3 text-sm text-red-600" role="alert">{msg}</p>}
          <button onClick={go} disabled={state === 'busy'} className="mt-6 h-12 w-full rounded-full bg-red-600 font-bold text-white disabled:opacity-50">{state === 'busy' ? 'Securing your account…' : 'Sign out everywhere'}</button>
        </>
      )}
    </AuthShell>
  )
}
