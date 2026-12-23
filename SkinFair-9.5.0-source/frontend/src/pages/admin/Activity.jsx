import { useState } from 'react'
import { BarChart3, Circle, Download, LogIn, LogOut, RefreshCw, Search, ShieldAlert, UserPlus, Users as UsersIcon } from 'lucide-react'
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import Avatar from '../../components/Avatar'
import { Badge, Button, Card, CardHeader, EmptyState, ErrorAlert, Segmented, Skeleton } from '../../components/ui'
import useAsync from '../../hooks/useAsync'
import { adminApi, download } from '../../utils/api'
import { useLiveEvent } from '../../utils/live'
import { fmtDate, timeAgo } from '../../utils/classes'
import { roleLabel } from '../../utils/roles'

const EVENT = {
  sign_in: ['Signed in', LogIn], sign_out: ['Signed out', LogOut], sign_out_all: ['Signed out everywhere', LogOut],
  session_ended: ['Session ended', LogOut], forced_sign_out: ['Signed out by admin', LogOut], account_created: ['Account created', UserPlus],
  two_step: ['Two-step code', ShieldAlert], password_reset: ['Password reset', ShieldAlert], view_as: ['View-as started', UsersIcon], view_as_end: ['View-as ended', UsersIcon],
}

const short = (iso) => new Date(iso + 'T00:00:00').toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
const tip = { contentStyle: { background: 'rgb(var(--surface, 255 255 255))', borderRadius: 12, border: '1px solid rgba(127,127,127,.25)' } }

function Charts({ d }) {
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card>
        <CardHeader icon={BarChart3} title="Sign-ins and failed sign-ins per day" />
        <div className="h-64 p-4">
          <ResponsiveContainer>
            <BarChart data={d.daily.map((x) => ({ ...x, label: short(x.day) }))}>
              <CartesianGrid strokeDasharray="3 3" stroke="currentColor" opacity={0.1} vertical={false} />
              <XAxis dataKey="label" fontSize={12} tickLine={false} /><YAxis allowDecimals={false} fontSize={12} width={28} tickLine={false} />
              <Tooltip {...tip} /><Legend iconType="circle" wrapperStyle={{ fontSize: 13 }} formatter={(v) => <span className="text-ink2">{v}</span>} />
              <Bar dataKey="sign_ins" name="Sign-ins" fill="#1E9E57" radius={[6, 6, 0, 0]} />
              <Bar dataKey="failed" name="Failed" fill="#DC2626" radius={[6, 6, 0, 0]} />
              <Bar dataKey="sign_outs" name="Sign-outs" fill="#94A3B8" radius={[6, 6, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </Card>
      <Card>
        <CardHeader icon={UserPlus} title="New users per week" />
        <div className="h-64 p-4">
          <ResponsiveContainer>
            <BarChart data={d.weekly_new_users.map((x) => ({ ...x, label: short(x.week) }))}>
              <CartesianGrid strokeDasharray="3 3" stroke="currentColor" opacity={0.1} vertical={false} />
              <XAxis dataKey="label" fontSize={12} tickLine={false} /><YAxis allowDecimals={false} fontSize={12} width={28} tickLine={false} />
              <Tooltip {...tip} />
              <Bar dataKey="new_users" name="New users" fill="#2563EB" radius={[6, 6, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </Card>
    </div>
  )
}

export default function Activity() {
  const [days, setDays] = useState(7)
  const [kind, setKind] = useState('')
  const [outcome, setOutcome] = useState('')
  const [q, setQ] = useState('')
  const [user, setUser] = useState('')
  const { data: d, loading, error, reload } = useAsync(() => adminApi.activity({ days, kind: kind || undefined, outcome: outcome || undefined, user: user || undefined, page_size: 150 }), [days, kind, outcome, user])
  useLiveEvent(['presence'], () => { clearTimeout(window.__sfActT); window.__sfActT = setTimeout(reload, 800) })
  if (error) return <ErrorAlert message={error} onRetry={reload} />
  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-5">
        {[['Online now', d?.stats.online_now], ['Sign-ins today', d?.stats.sign_ins_today], ['Sign-outs today', d?.stats.sign_outs_today], ['Failed today', d?.stats.failed_today], ['New users (7 days)', d?.stats.new_users_week]].map(([l, v]) => (
          <Card key={l} className="p-4"><p className="text-xs font-medium text-muted">{l}</p><p className="mt-1 text-3xl font-bold tabular-nums text-ink">{v ?? '—'}</p></Card>
        ))}
      </div>
      {d && <Charts d={d} />}
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <Card>
          <CardHeader icon={LogIn} title="Sign-in and sign-out log" subtitle="Every sign-in, sign-out and failed attempt, with device and IP address"
            action={<div className="flex gap-1"><Button size="sm" variant="secondary" onClick={async () => download(await adminApi.activityCsv(Math.max(days, 30)), `sign-in-activity.csv`)}><Download className="h-3.5 w-3.5" /> CSV</Button>
              <Button size="sm" variant="ghost" onClick={reload} aria-label="Refresh"><RefreshCw className="h-3.5 w-3.5" /></Button></div>} />
          <div className="flex flex-wrap items-center gap-2 border-b border-line px-5 py-3">
            <form onSubmit={(e) => { e.preventDefault(); setUser(q) }} className="relative"><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" /><input className="input w-56 pl-9" placeholder="Filter by e-mail…" value={q} onChange={(e) => setQ(e.target.value)} /></form>
            <Segmented value={kind} onChange={setKind} options={[['', 'All'], ['sign_in', 'Sign-ins'], ['sign_out', 'Sign-outs'], ['account_created', 'New accounts']]} />
            <Segmented value={outcome} onChange={setOutcome} options={[['', 'Any'], ['success', 'OK'], ['failure', 'Failed']]} />
            <Segmented value={days} onChange={setDays} options={[[1, '24 h'], [7, '7 d'], [30, '30 d']]} />
          </div>
          {loading ? <div className="p-5"><Skeleton className="h-72" /></div> : !d.items.length ? <EmptyState icon={LogIn} title="No activity in this period" /> : (
            <ul className="divide-y divide-line">
              {d.items.map((i, n) => {
                const [label, Icon] = EVENT[i.event] || [i.event, Circle]
                const fail = i.outcome === 'failure'
                return (
                  <li key={n} className="flex items-start gap-3 px-5 py-3 text-sm">
                    <span className={`mt-0.5 flex h-8 w-8 flex-none items-center justify-center rounded-full ${fail ? 'bg-red-50 text-red-600 dark:bg-red-500/10' : i.event.startsWith('sign_out') ? 'bg-subtle text-muted' : 'bg-accent-soft text-accent'}`}><Icon className="h-4 w-4" /></span>
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold text-ink">{i.user || 'unknown'} <span className={`font-medium ${fail ? 'text-red-600 dark:text-red-400' : 'text-ink2'}`}>· {fail ? `${label} failed` : label}</span></p>
                      <p className="text-xs text-muted">{[i.device, i.ip, i.method, i.reason?.replaceAll('_', ' ')].filter(Boolean).join(' · ')}</p>
                    </div>
                    <span className="whitespace-nowrap text-xs text-muted" title={fmtDate(i.at)}>{timeAgo(i.at)}</span>
                  </li>
                )
              })}
            </ul>
          )}
        </Card>
        <div className="space-y-6">
          <Card>
            <CardHeader icon={Circle} title="Online now" subtitle="The app open right now, or used in the last 5 minutes" />
            {loading ? <div className="p-5"><Skeleton className="h-24" /></div> : !d.online.length ? <p className="px-5 py-4 text-sm text-muted">Nobody else is online.</p> : (
              <ul className="divide-y divide-line">{d.online.map((o) => (
                <li key={o.user} className="flex items-center gap-3 px-5 py-2.5 text-sm">
                  <span className="relative"><Avatar name={o.name} size="h-9 w-9" /><span className="absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full bg-emerald-500 ring-2 ring-surface" /></span>
                  <div className="min-w-0 flex-1"><p className="truncate font-semibold text-ink">{o.name}</p><p className="truncate text-xs text-muted">{o.device} · {o.ip}</p></div>
                  <span className="text-xs text-muted">{timeAgo(o.last_active)}</span>
                </li>))}</ul>
            )}
          </Card>
          <Card>
            <CardHeader icon={UsersIcon} title="Last sign-in and sign-out per user" />
            {loading ? <div className="p-5"><Skeleton className="h-40" /></div> : (
              <ul className="max-h-[420px] divide-y divide-line overflow-y-auto">{d.people.map((p) => (
                <li key={p.user} className="px-5 py-2.5 text-sm">
                  <div className="flex items-center justify-between gap-2"><p className="truncate font-semibold text-ink">{p.name} {p.online && <Badge tone="green">online</Badge>} {!p.active && <Badge>disabled</Badge>}</p><span className="text-xs text-muted">{roleLabel(p.role)}</span></div>
                  <p className="truncate text-xs text-muted">{p.user}</p>
                  <p className="mt-0.5 text-xs text-ink2">In: {p.last_sign_in ? fmtDate(p.last_sign_in) : 'never'} · Out: {p.last_sign_out ? fmtDate(p.last_sign_out) : '—'}</p>
                </li>))}</ul>
            )}
          </Card>
        </div>
      </div>
    </div>
  )
}
