import { Cpu, Database, HardDrive, Loader2, RefreshCw, Workflow } from 'lucide-react'
import { useState } from 'react'
import { Badge, Button, Card, CardHeader, ErrorAlert, Progress, Skeleton, Switch } from '../../components/ui'
import { useToast } from '../../context/ToastContext'
import useAsync from '../../hooks/useAsync'
import { adminApi, errorMessage } from '../../utils/api'
import { timeAgo } from '../../utils/classes'

export const bytes = (n) => {
  if (n == null) return '—'
  const u = ['B', 'KB', 'MB', 'GB', 'TB']
  let i = 0
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++ }
  return `${n.toFixed(n < 10 && i ? 1 : 0)} ${u[i]}`
}
const uptime = (s) => (s > 86400 ? `${Math.floor(s / 86400)} d ${Math.floor((s % 86400) / 3600)} h` : s > 3600 ? `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min` : `${Math.floor(s / 60)} min`)

export default function System() {
  const toast = useToast()
  const { data: d, loading, error, reload } = useAsync(() => adminApi.system(), [])
  const [busy, setBusy] = useState(false)
  const onnx = async (v) => {
    setBusy(true)
    try { const r = await adminApi.setOnnx(v); toast.success(`Inference runtime: ${r.runtime}`); reload() } catch (e) { toast.error('Could not switch runtime', errorMessage(e)) } finally { setBusy(false) }
  }
  if (loading) return <Skeleton className="h-80" />
  if (error) return <ErrorAlert message={error} onRetry={reload} />
  const used = d.disk.used / d.disk.total
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card>
        <CardHeader icon={Cpu} title="Application" subtitle={`Version ${d.version} · ${d.env}`} action={<Button size="sm" variant="ghost" onClick={reload}><RefreshCw className="h-3.5 w-3.5" /> Refresh</Button>} />
        <dl className="grid grid-cols-2 gap-x-4 gap-y-3 p-5 text-sm">
          {[['Uptime', uptime(d.uptime_seconds)], ['Python', d.python], ['Platform', d.platform], ['Database', d.database],
            ['Users', d.counts.users], ['Analyses', d.counts.analyses], ['Active sessions', d.counts.active_sessions],
            ['E-mail', d.email.configured ? 'SMTP' : 'local outbox']].map(([k, v]) => (
            <div key={k}><dt className="text-xs text-muted">{k}</dt><dd className="truncate font-medium text-ink">{v}</dd></div>
          ))}
        </dl>
      </Card>
      <Card>
        <CardHeader icon={Cpu} title="Model" subtitle={d.model.version} action={<Badge tone={d.model.classifier ? 'green' : 'amber'}>{d.model.classifier ? 'ready' : 'loading'}</Badge>} />
        <div className="space-y-4 p-5 text-sm">
          <div className="flex items-center justify-between gap-4">
            <div><p className="font-medium text-ink">ONNX Runtime</p><p className="text-xs text-muted">Faster CPU inference. Off = PyTorch. Now: <b>{d.model.runtime}</b></p></div>
            {busy ? <Loader2 className="h-5 w-5 animate-spin text-muted" /> : <Switch checked={d.model.onnx_enabled} disabled={!d.model.onnx_available && !d.model.onnx_enabled} label="ONNX Runtime" onChange={onnx} />}
          </div>
          <div className="flex flex-wrap gap-1.5 text-xs">
            <Badge tone={d.model.diffusion ? 'green' : 'neutral'}>diffusion {d.model.diffusion ? 'on' : 'off'}</Badge>
            <Badge tone={d.model.screening ? 'green' : 'neutral'}>screening {d.model.screening ? 'on' : 'off'}</Badge>
            <Badge tone={d.model.uncertainty ? 'green' : 'neutral'}>uncertainty {d.model.uncertainty ? 'on' : 'off'}</Badge>
            <Badge>{d.model.device}</Badge>
          </div>
          <ul className="divide-y divide-line rounded-2xl text-xs ring-1 ring-line">
            {d.models.map((m) => <li key={m.name} className="flex justify-between px-3 py-1.5"><span className="font-mono text-ink2">{m.name}</span><span className="text-muted">{bytes(m.bytes)}</span></li>)}
          </ul>
        </div>
      </Card>
      <Card>
        <CardHeader icon={HardDrive} title="Disk usage" subtitle={`${bytes(d.disk.free)} free of ${bytes(d.disk.total)}`} />
        <div className="space-y-3 p-5 text-sm">
          <Progress value={used} color={used > 0.9 ? '#dc2626' : used > 0.75 ? '#d97706' : undefined} className="h-2" />
          <ul className="grid grid-cols-2 gap-2">
            {Object.entries(d.disk.data).map(([k, v]) => <li key={k} className="flex justify-between rounded-xl bg-subtle px-3 py-2"><span className="capitalize text-muted">{k}</span><span className="font-medium tabular-nums text-ink">{bytes(v)}</span></li>)}
          </ul>
        </div>
      </Card>
      <Card>
        <CardHeader icon={Workflow} title="Background jobs" subtitle={`${d.email.retrying} e-mail(s) waiting to retry · ${d.email.failed} failed`} />
        <ul className="divide-y divide-line text-sm">
          {d.jobs.map((j) => (
            <li key={j.key} className="flex items-center justify-between gap-3 px-5 py-2.5">
              <span className="font-mono text-xs text-ink2">{j.key}</span>
              <span className="flex items-center gap-2 text-xs text-muted">{j.last_run_at ? timeAgo(j.last_run_at) : 'never'}
                <Badge tone={!j.enabled ? 'neutral' : j.last_status === 'error' ? 'red' : 'green'}>{!j.enabled ? 'paused' : j.last_status || 'waiting'}</Badge></span>
            </li>
          ))}
        </ul>
        <p className="flex items-center gap-1.5 border-t border-line px-5 py-3 text-xs text-muted"><Database className="h-3.5 w-3.5" /> Run or pause jobs on the Automations page.</p>
      </Card>
    </div>
  )
}
