import { useState } from 'react'
import { Gauge, ShieldCheck } from 'lucide-react'
import { Badge, Card, CardHeader, EmptyState, ErrorAlert, Segmented, Skeleton } from '../../components/ui'
import useAsync from '../../hooks/useAsync'
import { adminApi } from '../../utils/api'

const ago = (t) => { const m = Math.round((Date.now() / 1000 - t) / 60); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago` }

export default function RateLimits() {
  const [hours, setHours] = useState(24)
  const { data: d, loading, error, reload } = useAsync(() => adminApi.rateLimits(hours), [hours])
  if (loading) return <Skeleton className="h-80" />
  if (error) return <ErrorAlert message={error} onRetry={reload} />
  const List = ({ rows, k }) => (rows.length === 0 ? <p className="px-5 py-4 text-sm text-muted">None</p> : (
    <ul className="divide-y divide-line text-sm">{rows.map((r) => <li key={r[k]} className="flex justify-between px-5 py-2"><span className="font-mono text-xs text-ink2">{r[k]}</span><Badge tone={r.count > 20 ? 'red' : 'amber'}>{r.count}</Badge></li>)}</ul>))
  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-3">
        <Card className="p-4"><p className="text-xs text-muted">Rate limiting</p><p className="mt-1 text-2xl font-bold text-ink">{d.enabled ? 'On' : 'Off'}</p><p className="text-xs text-muted">per {d.per}</p></Card>
        <Card className="p-4"><p className="text-xs text-muted">Requests refused</p><p className="mt-1 text-2xl font-bold tabular-nums text-ink">{d.blocked_total}</p><p className="text-xs text-muted">in the last {hours} h (since restart)</p></Card>
        <Card className="p-4"><p className="text-xs text-muted">Limited endpoints</p><p className="mt-1 text-2xl font-bold tabular-nums text-ink">{d.configured.length}</p></Card>
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card><CardHeader icon={Gauge} title="Refused by endpoint" action={<Segmented value={hours} onChange={setHours} options={[[1, '1 h'], [24, '24 h'], [168, '7 d']]} />} /><List rows={d.by_path} k="path" /></Card>
        <Card><CardHeader icon={Gauge} title="Refused by IP address" /><List rows={d.by_ip} k="ip" /></Card>
      </div>
      <Card>
        <CardHeader icon={ShieldCheck} title="Limits in force" />
        <ul className="grid gap-x-6 divide-y divide-line text-sm sm:grid-cols-2 sm:divide-y-0">
          {d.configured.map((c, i) => <li key={i} className="flex justify-between gap-3 px-5 py-2"><span className="truncate font-mono text-xs text-ink2">{c.methods.join(',')} {c.path}</span><span className="whitespace-nowrap text-xs font-semibold text-ink">{c.limit}</span></li>)}
        </ul>
      </Card>
      <Card>
        <CardHeader icon={Gauge} title="Recent refusals" />
        {d.recent.length === 0 ? <EmptyState icon={ShieldCheck} title="No requests refused" /> : (
          <ul className="max-h-80 divide-y divide-line overflow-y-auto text-sm">
            {d.recent.map((e, i) => <li key={i} className="flex justify-between gap-3 px-5 py-2"><span className="font-mono text-xs text-ink2">{e.method} {e.path} · {e.ip}</span><span className="text-xs text-muted">{e.limit} · {ago(e.at)}</span></li>)}
          </ul>
        )}
      </Card>
    </div>
  )
}
