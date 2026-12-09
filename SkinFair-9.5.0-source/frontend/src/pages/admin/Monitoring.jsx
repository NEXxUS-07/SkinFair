import { useEffect, useState } from 'react'
import { Activity, AlertTriangle, CheckCircle2, Cpu, Database, HardDrive, Mail, RefreshCw, Archive, Timer, Workflow, XCircle, Globe2 } from 'lucide-react'
import { Area, AreaChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Button, Card, CardHeader, ErrorAlert, Segmented, Skeleton } from '../../components/ui'
import useAsync from '../../hooks/useAsync'
import { adminApi } from '../../utils/api'
import { desktop, isDesktop } from '../../utils/desktop'

const ICON = { database: Database, model: Cpu, disk: HardDrive, email: Mail, backup: Archive, jobs: Workflow, errors: AlertTriangle }
const LABEL = { database: 'Database', model: 'AI model', disk: 'Disk space', email: 'E-mail', backup: 'Backups', jobs: 'Background jobs', errors: 'Server errors' }
const TONE = {
  ok: ['text-emerald-600 dark:text-emerald-400', CheckCircle2, 'OK'],
  warn: ['text-amber-600 dark:text-amber-400', AlertTriangle, 'Check'],
  fail: ['text-red-600 dark:text-red-400', XCircle, 'Problem'],
}
const hhmm = (iso) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
const tip = { contentStyle: { background: 'rgb(var(--surface, 255 255 255))', borderRadius: 12, border: '1px solid rgba(127,127,127,.25)' } }
const up = (s) => (s > 86400 ? `${Math.floor(s / 86400)} d ${Math.floor((s % 86400) / 3600)} h` : `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`)

function Check({ k, c }) {
  const [cls, I, word] = TONE[c.status]
  const Icon = ICON[k] || Activity
  return (
    <Card className="p-4">
      <div className="flex items-center gap-3">
        <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-subtle text-ink2"><Icon className="h-5 w-5" /></span>
        <div className="min-w-0 flex-1"><p className="text-sm font-bold text-ink">{LABEL[k] || k}</p><p className="truncate text-xs text-muted" title={c.detail}>{c.detail}</p></div>
        <span className={`inline-flex items-center gap-1 text-xs font-bold ${cls}`}><I className="h-4 w-4" />{word}</span>
      </div>
    </Card>
  )
}

/** Desktop app only: state of the "phone from anywhere" tunnel. */
function TunnelCheck() {
  const [r, setR] = useState(null)
  useEffect(() => { if (isDesktop) { desktop.getSettings().then((s) => setR(s.remote)); return desktop.onRemoteStatus?.(setR) } return undefined }, [])
  if (!r) return null
  const status = !r.enabled ? null : r.state === 'on' ? 'ok' : r.state === 'error' || r.state === 'missing' ? 'fail' : 'warn'
  if (!status) return <Check k="tunnel" c={{ status: 'ok', detail: 'Phone from anywhere is off' }} />
  return <Check k="tunnel" c={{ status, detail: r.state === 'on' ? r.url : r.error || r.state }} />
}
ICON.tunnel = Globe2
LABEL.tunnel = 'Phone from anywhere'

export default function Monitoring() {
  const [minutes, setMinutes] = useState(60)
  const { data, loading, error, reload } = useAsync(() => adminApi.monitor(minutes), [minutes])
  useEffect(() => { const t = setInterval(reload, 30000); return () => clearInterval(t) }, [reload])
  if (error) return <ErrorAlert message={error} onRetry={reload} />
  if (!data) return <Skeleton className="h-96" />
  const h = data.health
  const series = data.series.map((x) => ({ ...x, label: hhmm(x.t) }))
  const [ocls, OI, oword] = TONE[h.overall]
  return (
    <div className="space-y-6">
      <Card className="flex flex-wrap items-center gap-4 p-5">
        <span className={`flex h-12 w-12 items-center justify-center rounded-2xl bg-subtle ${ocls}`}><OI className="h-6 w-6" /></span>
        <div className="min-w-0 flex-1">
          <p className="text-lg font-extrabold text-ink">{h.overall === 'ok' ? 'Everything is working' : h.overall === 'warn' ? 'Working, with warnings' : 'Something needs attention'}</p>
          <p className="text-sm text-muted">Version {h.version} · running for {up(h.uptime_s)} · checked every 5 minutes, problems are e-mailed to super admins</p>
        </div>
        <span className={`text-sm font-bold ${ocls}`}>{oword}</span>
        <Button variant="secondary" size="sm" onClick={reload} disabled={loading}><RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} /> Refresh</Button>
      </Card>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {Object.entries(h.checks).map(([k, c]) => <Check key={k} k={k} c={c} />)}
        <TunnelCheck />
      </div>
      <div className="flex justify-end"><Segmented value={String(minutes)} onChange={(v) => setMinutes(Number(v))} options={[['60', 'Last hour'], ['360', '6 hours'], ['1440', '24 hours']]} /></div>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader icon={Activity} title="Requests and server errors per minute" />
          <div className="h-60 p-4"><ResponsiveContainer>
            <AreaChart data={series}>
              <CartesianGrid strokeDasharray="3 3" stroke="currentColor" opacity={0.1} vertical={false} />
              <XAxis dataKey="label" fontSize={11} tickLine={false} minTickGap={30} /><YAxis allowDecimals={false} fontSize={11} width={30} tickLine={false} />
              <Tooltip {...tip} />
              <Area type="monotone" dataKey="requests" name="Requests" stroke="#16a34a" fill="#16a34a" fillOpacity={0.15} />
              <Area type="monotone" dataKey="errors" name="Server errors" stroke="#ef4444" fill="#ef4444" fillOpacity={0.25} />
            </AreaChart>
          </ResponsiveContainer></div>
        </Card>
        <Card>
          <CardHeader icon={Timer} title="Speed" subtitle="95th-percentile response time and average AI analysis time (ms)" />
          <div className="h-60 p-4"><ResponsiveContainer>
            <LineChart data={series}>
              <CartesianGrid strokeDasharray="3 3" stroke="currentColor" opacity={0.1} vertical={false} />
              <XAxis dataKey="label" fontSize={11} tickLine={false} minTickGap={30} /><YAxis fontSize={11} width={40} tickLine={false} />
              <Tooltip {...tip} />
              <Line type="monotone" dataKey="p95_ms" name="Response p95" stroke="#2563eb" dot={false} connectNulls />
              <Line type="monotone" dataKey="model_ms" name="AI analysis" stroke="#a855f7" dot={false} connectNulls />
            </LineChart>
          </ResponsiveContainer></div>
        </Card>
      </div>
    </div>
  )
}
