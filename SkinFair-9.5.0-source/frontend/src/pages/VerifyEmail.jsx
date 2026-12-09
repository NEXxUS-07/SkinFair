import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { CheckCircle2, Loader2, MailX } from 'lucide-react'
import AuthShell, { AuthIcon } from '../components/AuthShell'
import { useAuth } from '../context/AuthContext'
import { errorMessage } from '../utils/api'

export default function VerifyEmail() {
  const [params] = useSearchParams()
  const { verifyEmail } = useAuth()
  const nav = useNavigate()
  const [state, setState] = useState({ status: 'working' })
  const once = useRef(false)

  useEffect(() => {
    if (once.current) return
    once.current = true // links are single-use: never submit twice (React strict mode runs effects twice)
    const token = params.get('token')
    if (!token) { setState({ status: 'error', message: 'This link is missing its token.' }); return }
    verifyEmail(token)
      .then(() => { setState({ status: 'ok' }); setTimeout(() => nav('/', { replace: true }), 1500) })
      .catch((e) => setState({ status: 'error', message: errorMessage(e) }))
  }, [params, verifyEmail, nav])

  return (
    <AuthShell>
      {state.status === 'working' && (<><AuthIcon icon={Loader2} /><h2 className="text-[28px] font-extrabold tracking-tight text-ink">Verifying…</h2></>)}
      {state.status === 'ok' && (
        <><AuthIcon icon={CheckCircle2} /><h2 className="text-[28px] font-extrabold tracking-tight text-ink">E-mail verified</h2>
          <p className="mt-2 text-sm text-muted">Your account is active. Taking you to your dashboard…</p></>
      )}
      {state.status === 'error' && (
        <><AuthIcon icon={MailX} tone="red" /><h2 className="text-[28px] font-extrabold tracking-tight text-ink">Link not valid</h2>
          <p className="mt-2 text-sm text-muted">{state.message}</p>
          <p className="mt-2 text-sm text-muted">Sign in with your e-mail and password and choose <b>Resend verification e-mail</b> to get a new link.</p>
          <Link to="/login" className="mt-6 flex h-12 items-center justify-center rounded-full bg-brand-600 text-sm font-semibold text-white hover:bg-brand-700">Go to sign in</Link></>
      )}
    </AuthShell>
  )
}
