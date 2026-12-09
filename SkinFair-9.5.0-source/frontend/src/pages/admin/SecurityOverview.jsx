import { useState } from 'react'
import { Lock, LogOut, MonitorSmartphone, Network, Plus, ShieldAlert, ShieldCheck, X } from 'lucide-react'
import { Badge, Button, Card, CardHeader, EmptyState, ErrorAlert, Segmented, Skeleton, Switch } from '../../components/ui'
import { useAuth } from '../../context/AuthContext'
import { useToast } from '../../context/ToastContext'
import useAsync from '../../hooks/useAsync'
import { adminApi, errorMessage } from '../../utils/api'
import { fmtDate, timeAgo } from '../../utils/classes'
import { roleLabel } from '../../utils/roles'

export default function SecurityOverview() {
  const toast = useToast()
  const [days, setDays] = useState(7)
  const { data: d, loading, error, reload } = useAsync(() => adminApi.security(days), [days])
  const revoke = async (s) => {
    if (!window.confirm(`End this session for ${s.user}?`)) return
    try { await adminApi.revokeSession(s.id); toast.success('Session ended'); reload() } catch (e) { toast.error('Could not end session', errorMessage(e)) }
  }
  const unlock = async (u) => {
    try { await adminApi.update(u.id, { unlock: true }); toast.success('Account unlocked', u.email); reload() } catch (e) { toast.error('Unlock failed', errorMessage(e)) }
  }
  if (loading) return <Skeleton className="h-96" />
  if (error) return <ErrorAlert message={error} onRetry={reload} />
  const pct = d.two_factor.users ? Math.round((100 * d.two_factor.with_2fa) / d.two_factor.users) : 0
  return (
    <div className="space-y-6">
      <NetworkLock />
      <div className="grid gap-4 sm:grid-cols-4">
        {[['Failed sign-ins', d.failed_sign_ins.length], ['Locked accounts', d.locked_accounts.length], ['Active sessions', d.sessions.length], ['Users with 2FA', `${pct}%`]].map(([l, v]) => (
          <Card key={l} className="p-4"><p className="text-xs text-muted">{l}</p><p className="mt-1 text-2xl font-bold tabular-nums text-ink">{v}</p></Card>
        ))}
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader icon={ShieldAlert} title="Failed sign-ins" subtitle="Wrong passwords and wrong codes" action={<Segmented value={days} onChange={setDays} options={[[1, '24 h'], [7, '7 d'], [30, '30 d']]} />} />
          {d.failed_by_ip.length > 0 && (
            <div className="flex flex-wrap gap-1.5 border-b border-line px-5 py-3 text-xs">{d.failed_by_ip.slice(0, 8).map((x) => <Badge key={x.ip} tone={x.count >= 10 ? 'red' : 'neutral'}>{x.ip} · {x.count}</Badge>)}</div>
          )}
          {d.failed_sign_ins.length === 0 ? <EmptyState icon={ShieldCheck} title="No failed sign-ins" /> : (
            <ul className="max-h-96 divide-y divide-line overflow-y-auto text-sm">
              {d.failed_sign_ins.map((f, i) => (
                <li key={i} className="flex items-center justify-between gap-3 px-5 py-2.5">
                  <div className="min-w-0"><p className="truncate text-ink">{f.email || 'unknown'}</p><p className="text-xs text-muted">{f.ip} · {f.reason || f.action}</p></div>
                  <span className="whitespace-nowrap text-xs text-muted" title={fmtDate(f.at)}>{timeAgo(f.at)}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card>
          <CardHeader icon={Lock} title="Locked accounts" subtitle="Locked after too many wrong passwords" />
          {d.locked_accounts.length === 0 ? <EmptyState icon={ShieldCheck} title="No locked accounts" /> : (
            <ul className="divide-y divide-line text-sm">
              {d.locked_accounts.map((u) => (
                <li key={u.id} className="flex items-center justify-between gap-3 px-5 py-2.5">
                  <div><p className="text-ink">{u.email}</p><p className="text-xs text-muted">until {fmtDate(u.locked_until)} · {u.failed_attempts} attempts</p></div>
                  <button onClick={() => unlock(u)} className="text-xs font-semibold text-accent hover:underline">Unlock</button>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
      <Card>
        <CardHeader icon={MonitorSmartphone} title="All active sessions" subtitle="Every signed-in device across the workspace" />
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-sm">
            <thead className="bg-subtle/60 text-left text-[11px] uppercase tracking-wide text-muted"><tr><th className="px-5 py-2.5">User</th><th className="px-5 py-2.5">Device</th><th className="px-5 py-2.5">IP</th><th className="px-5 py-2.5">Last active</th><th className="px-5 py-2.5" /></tr></thead>
            <tbody className="divide-y divide-line">
              {d.sessions.map((s) => (
                <tr key={s.id}>
                  <td className="px-5 py-2.5"><p className="text-ink">{s.user}</p><p className="text-xs text-muted">{roleLabel(s.role)}{s.view_as && ' · view-as'}</p></td>
                  <td className="px-5 py-2.5 text-ink2">{s.device} <span className="text-xs text-muted">· {s.method}</span></td>
                  <td className="px-5 py-2.5 font-mono text-xs text-muted">{s.ip}</td>
                  <td className="px-5 py-2.5 text-muted">{timeAgo(s.last_used_at)}</td>
                  <td className="px-5 py-2.5 text-right"><button onClick={() => revoke(s)} className="inline-flex items-center gap-1 text-xs font-semibold text-red-600 hover:underline dark:text-red-400"><LogOut className="h-3.5 w-3.5" /> End</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  )
}

/** Admin panel network lock: only this computer and the listed networks (e.g. the clinic Wi-Fi) can open the admin panel. */
function NetworkLock() {
  const toast = useToast()
  const { user } = useAuth()
  const { data, reload } = useAsync(() => (user?.role === 'super_admin' ? adminApi.network() : Promise.resolve(null)), [])
  const [f, setF] = useState(null)
  const [add, setAdd] = useState('')
  const [busy, setBusy] = useState(false)
  if (!data) return null
  const cfg = f || { enabled: data.enabled, allowed: data.allowed }
  const save = async (next) => {
    setBusy(true)
    try { const r = await adminApi.saveNetwork(next); setF(null); toast.success(r.enabled ? 'Admin panel locked to the listed networks' : 'Network lock off'); reload() } catch (e) { toast.error('Not saved', errorMessage(e)) } finally { setBusy(false) }
  }
  const addNet = (n) => { const v = (n || '').trim(); if (v && !cfg.allowed.includes(v)) setF({ ...cfg, allowed: [...cfg.allowed, v] }); setAdd('') }
  return (
    <Card>
      <CardHeader icon={Network} title="Admin panel network lock" subtitle="Only this computer and the networks below can open the admin panel. The rest of the app is not affected."
        action={<Switch checked={cfg.enabled} label="Lock" onChange={(v) => setF({ ...cfg, enabled: v })} />} />
      <div className="space-y-4 p-5 text-sm">
        <p className="text-ink2">Your address now: <span className="font-mono font-semibold text-ink">{data.your_ip}</span>{data.suggested ? <> · your network <span className="font-mono">{data.suggested}</span></> : null}</p>
        <div className="flex flex-wrap gap-2">
          <Badge tone="green">This computer (always allowed)</Badge>
          {cfg.allowed.map((n) => (
            <span key={n} className="inline-flex items-center gap-1 rounded-full bg-subtle px-3 py-1 font-mono text-xs text-ink ring-1 ring-line">{n}
              <button type="button" aria-label={`Remove ${n}`} onClick={() => setF({ ...cfg, allowed: cfg.allowed.filter((x) => x !== n) })} className="text-muted hover:text-red-600"><X className="h-3.5 w-3.5" /></button></span>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input className="input max-w-xs font-mono" placeholder="e.g. 192.168.1.0/24" value={add} onChange={(e) => setAdd(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && addNet(add)} aria-label="Network to allow" />
          <Button variant="secondary" onClick={() => addNet(add)}><Plus className="h-4 w-4" /> Add</Button>
          {data.suggested && !cfg.allowed.includes(data.suggested) && <Button variant="secondary" onClick={() => addNet(data.suggested)}>Add my current network</Button>}
          <Button onClick={() => save(cfg)} disabled={busy || !f}>Save</Button>
        </div>
        <p className="text-xs text-muted">A change that would lock you out is refused. On the SkinFair computer itself the admin panel always opens, so you can switch the lock off there.</p>
      </div>
    </Card>
  )
}
