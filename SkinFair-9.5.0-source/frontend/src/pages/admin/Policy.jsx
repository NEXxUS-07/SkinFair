import { useEffect, useState } from 'react'
import { KeyRound, Loader2, Save, ShieldCheck, Timer } from 'lucide-react'
import { Button, Card, CardHeader, ErrorAlert, Skeleton, Switch } from '../../components/ui'
import { useToast } from '../../context/ToastContext'
import useAsync from '../../hooks/useAsync'
import { adminApi, errorMessage } from '../../utils/api'

export default function Policy() {
  const toast = useToast()
  const { data, loading, error, reload } = useAsync(() => adminApi.policy(), [])
  const [p, setP] = useState(null)
  const [domains, setDomains] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (data) { setP(data); setDomains((data.allowed_signup_domains || []).join(', ')) } }, [data])
  if (loading || (!p && !error)) return <Skeleton className="h-96" />
  if (error) return <ErrorAlert message={error} onRetry={reload} />
  const save = async () => {
    setBusy(true)
    try {
      const r = await adminApi.savePolicy({ ...p, allowed_signup_domains: domains.split(/[\s,;]+/).filter(Boolean) })
      setP(r); setDomains(r.allowed_signup_domains.join(', ')); toast.success('Policies saved')
    } catch (e) { toast.error('Could not save', errorMessage(e)) } finally { setBusy(false) }
  }
  return (
    <div className="space-y-6">
      <Card>
        <CardHeader icon={ShieldCheck} title="Two-step verification" subtitle="Who must use a second factor at sign-in" />
        <div className="grid gap-3 p-5 sm:grid-cols-3" role="radiogroup">
          {[['none', 'Optional', 'Users choose for themselves'], ['admins', 'Admins', 'Admins and super admins must use it'], ['all', 'Everyone', 'Every account must use it']].map(([v, l, t]) => (
            <button key={v} role="radio" aria-checked={p.require_2fa === v} onClick={() => setP({ ...p, require_2fa: v })}
              className={`rounded-2xl border p-4 text-left transition ${p.require_2fa === v ? 'border-brand-500 bg-accent-soft ring-1 ring-brand-500' : 'border-line hover:bg-subtle'}`}>
              <p className="font-medium text-ink">{l}</p><p className="mt-0.5 text-xs text-muted">{t}</p>
            </button>
          ))}
        </div>
        <p className="px-5 pb-5 text-xs text-muted">People who must use it but have no authenticator app get a code by e-mail. Set up mail first, or they cannot sign in.</p>
      </Card>
      <Card>
        <CardHeader icon={KeyRound} title="Passwords and sign-up" />
        <div className="space-y-5 p-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <label><span className="label">Minimum length</span><input type="number" min={8} max={64} className="input" value={p.password_min_length} onChange={(e) => setP({ ...p, password_min_length: Number(e.target.value) })} /></label>
            <label><span className="label">Allowed sign-up domains</span><input className="input" placeholder="hospital.org, clinic.in (empty = anyone)" value={domains} onChange={(e) => setDomains(e.target.value)} /></label>
          </div>
          {[['password_require_symbol', 'Require a symbol', 'For example ! # @ in every new password'],
            ['breach_check', 'Block breached passwords', 'Checks new passwords against Have I Been Pwned. Only the first 5 characters of a hash are sent; skipped when offline.']].map(([k, l, t]) => (
            <div key={k} className="flex items-center justify-between gap-4"><div><p className="text-sm font-medium text-ink">{l}</p><p className="text-xs text-muted">{t}</p></div><Switch checked={!!p[k]} label={l} onChange={(v) => setP({ ...p, [k]: v })} /></div>
          ))}
        </div>
      </Card>
      <Card>
        <CardHeader icon={Timer} title="Session timeout" subtitle="Sign people out after a period without activity" />
        <div className="flex flex-wrap items-center gap-3 p-5">
          <select className="input w-56" value={p.session_timeout_minutes} onChange={(e) => setP({ ...p, session_timeout_minutes: Number(e.target.value) })}>
            {[[0, 'Never (stay signed in 14 days)'], [15, '15 minutes'], [30, '30 minutes'], [60, '1 hour'], [240, '4 hours'], [480, '8 hours']].map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
          <p className="text-xs text-muted">Useful on shared clinic computers.</p>
        </div>
      </Card>
      <div className="flex justify-end"><Button onClick={save} disabled={busy}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save policies</Button></div>
    </div>
  )
}
