import { useState } from 'react'
import { Activity, Gauge, Smartphone, Users } from 'lucide-react'
import { Card, CardHeader, ErrorAlert, Segmented, Skeleton } from '../../components/ui'
import useAsync from '../../hooks/useAsync'
import { adminApi } from '../../utils/api'

const Stat = ({ icon: Icon, label, value, hint }) => (
  <Card className="p-4">
    <div className="flex items-center gap-3">
      <span className="flex h-10 w-10 flex-none items-center justify-center rounded-2xl bg-accent-soft text-accent"><Icon className="h-5 w-5" /></span>
      <div className="min-w-0">
        <p className="text-xs font-semibold text-muted">{label}</p>
        <p className="text-2xl font-extrabold tabular-nums text-ink">{value ?? '—'}</p>
        {hint && <p className="truncate text-[11px] text-muted">{hint}</p>}
      </div>
    </div>
  </Card>
)

/** Admin: how SkinFair is used - analyses per day, active people, speed, busiest users and phones. */
export default function Usage() {
  const [days, setDays] = useState(30)
  const { data, loading, error, reload } = useAsync(() => adminApi.usage(days), [days])
  if (error) return <ErrorAlert message={error} onRetry={reload} />
  const max = Math.max(1, ...((data?.per_day || []).map((d) => d.lesion + d.skin)))
  return (
    <div className="space-y-4" data-testid="usage">
      <div className="flex justify-end">
        <Segmented value={days} onChange={setDays} options={[[7, '7 days'], [30, '30 days'], [90, '90 days'], [365, 'Year']]} />
      </div>
      {loading && !data ? <Skeleton className="h-72" /> : data && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Stat icon={Activity} label="Analyses" value={data.totals.analyses} hint={`${data.totals.lesion} lesion · ${data.totals.skin} skin photo · ${data.totals.per_day_avg}/day`} />
            <Stat icon={Users} label="Active people" value={data.people.active_7d} hint={`7 days · ${data.people.active_30d} in 30 days · ${data.people.new} new`} />
            <Stat icon={Gauge} label="Analysis speed" value={data.speed_ms.median != null ? `${(data.speed_ms.median / 1000).toFixed(1)} s` : '—'}
              hint={data.speed_ms.p90 != null ? `9 in 10 under ${(data.speed_ms.p90 / 1000).toFixed(1)} s` : 'No analyses yet'} />
            <Stat icon={Smartphone} label="Phones in use" value={data.phones_active_30d} hint="Signed in during the last 30 days" />
          </div>
          <Card>
            <CardHeader title="Analyses per day" subtitle="Lesion photos and skin photos" />
            <div className="px-5 pb-5">
              <div className="flex h-44 items-end gap-[2px]" role="img" aria-label="Analyses per day">
                {data.per_day.map((d) => (
                  <div key={d.date} className="flex h-full min-w-0 flex-1 flex-col justify-end" title={`${d.date}: ${d.lesion} lesion, ${d.skin} skin`}>
                    <div className="rounded-t-sm bg-accent/50" style={{ height: `${(d.skin / max) * 100}%` }} />
                    <div className="bg-accent" style={{ height: `${(d.lesion / max) * 100}%` }} />
                  </div>
                ))}
              </div>
              <div className="mt-2 flex justify-between text-[11px] text-muted"><span>{data.per_day[0]?.date}</span><span>{data.per_day.at(-1)?.date}</span></div>
              <div className="mt-2 flex gap-4 text-xs text-muted">
                <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-accent" />Lesion</span>
                <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-accent/50" />Skin photo</span>
              </div>
            </div>
          </Card>
          <Card>
            <CardHeader title="Busiest users" subtitle={`Most analyses in the last ${days} days`} />
            {data.top_users.length ? (
              <ul className="divide-y divide-line">
                {data.top_users.map((u, i) => (
                  <li key={i} className="flex items-center justify-between gap-3 px-5 py-3 text-sm">
                    <span className="min-w-0 truncate font-semibold text-ink">{u.name} <span className="font-normal capitalize text-muted">· {u.role.replace('_', ' ')}</span></span>
                    <span className="flex-none font-bold tabular-nums text-ink">{u.analyses}</span>
                  </li>
                ))}
              </ul>
            ) : <p className="px-5 pb-5 text-sm text-muted">No analyses in this period.</p>}
          </Card>
        </>
      )}
    </div>
  )
}
