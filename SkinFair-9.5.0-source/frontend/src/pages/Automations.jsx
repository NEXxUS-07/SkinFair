import { useState } from 'react'
import { BellRing, CalendarClock, CheckCircle2, Clock, DatabaseBackup, HeartPulse, Loader2, Mail, Play, ShieldCheck, Trash2, TrendingUp, Workflow, XCircle } from 'lucide-react'
import { Badge, Button, Card, CardHeader, EmptyState, ErrorAlert, PageHeader, Skeleton } from '../components/ui'
import { useAuth } from '../context/AuthContext'
import { useToast } from '../context/ToastContext'
import useAsync from '../hooks/useAsync'
import { automationApi, errorMessage } from '../utils/api'
import { fmtDate, timeAgo } from '../utils/classes'

const ICONS = { follow_up_reminders: BellRing, weekly_digest: Mail, security_cleanup: ShieldCheck, database_backup: DatabaseBackup,
  drift_monitor: TrendingUp, model_health: HeartPulse, upload_retention: Trash2 }
const INTERVALS = [[60, 'Every hour'], [360, 'Every 6 hours'], [720, 'Every 12 hours'], [1440, 'Daily'], [10080, 'Weekly']]
const every = (m) => INTERVALS.find(([v]) => v === m)?.[1] || (m < 60 ? `Every ${m} min` : m % 1440 === 0 ? `Every ${m / 1440} days` : `Every ${Math.round(m / 60)} h`)

function StatusDot({ status }) {
  if (status === 'ok') return <CheckCircle2 className="h-4 w-4 text-brand-500" aria-label="Last run succeeded" />
  if (status === 'error') return <XCircle className="h-4 w-4 text-red-500" aria-label="Last run failed" />
  return <Clock className="h-4 w-4 text-muted" aria-label="Not run yet" />
}

function JobCard({ job, admin, onChanged }) {
  const toast = useToast()
  const [busy, setBusy] = useState('')
  const Icon = ICONS[job.key] || Workflow
  const run = async () => {
    setBusy('run')
    try {
      const r = await automationApi.run(job.key)
      r.status === 'ok' ? toast.success(job.title, r.summary) : toast.error(`${job.title} failed`, r.summary)
      onChanged()
    } catch (e) { toast.error('Could not run job', errorMessage(e)) } finally { setBusy('') }
  }
  const update = async (body) => {
    setBusy('update')
    try { await automationApi.update(job.key, body); onChanged() } catch (e) { toast.error('Could not update job', errorMessage(e)) } finally { setBusy('') }
  }
  return (
    <Card className={`flex flex-col p-5 transition ${job.enabled ? '' : 'opacity-70'}`}>
      <div className="flex items-start gap-3">
        <div className={`flex h-11 w-11 flex-none items-center justify-center rounded-full ${job.enabled ? 'bg-accent-soft text-accent' : 'bg-subtle text-muted'}`}><Icon className="h-5 w-5" /></div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-semibold text-ink">{job.title}</h3>
            {admin ? (
              <button role="switch" aria-checked={job.enabled} aria-label={`${job.enabled ? 'Pause' : 'Enable'} ${job.title}`} disabled={busy === 'update'}
                onClick={() => update({ enabled: !job.enabled })}
                className={`relative h-6 w-11 flex-none rounded-full transition ${job.enabled ? 'bg-brand-600' : 'bg-line'}`}>
                <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${job.enabled ? 'left-[22px]' : 'left-0.5'}`} />
              </button>
            ) : <Badge tone={job.enabled ? 'green' : 'neutral'}>{job.enabled ? 'On' : 'Paused'}</Badge>}
          </div>
          <p className="mt-1 text-sm leading-relaxed text-muted">{job.description}</p>
        </div>
      </div>
      <div className="mt-4 rounded-2xl bg-subtle p-3 text-sm">
        <p className="flex items-center gap-2 text-ink2"><StatusDot status={job.last_status} />
          {job.last_run ? <span className="min-w-0 flex-1 truncate" title={job.last_run.summary}>{job.last_run.summary}</span> : <span className="text-muted">Not run yet</span>}
        </p>
        <p className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
          {job.last_run_at && <span>Last: {timeAgo(job.last_run_at)}</span>}
          {job.enabled && job.next_run_at && <span>Next: {fmtDate(job.next_run_at)}</span>}
        </p>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        {admin ? (
          <select aria-label={`Schedule for ${job.title}`} className="input h-10 w-auto flex-1 py-0" value={job.interval_minutes} disabled={busy === 'update'}
            onChange={(e) => update({ interval_minutes: Number(e.target.value) })}>
            {!INTERVALS.some(([v]) => v === job.interval_minutes) && <option value={job.interval_minutes}>{every(job.interval_minutes)}</option>}
            {INTERVALS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        ) : <span className="flex flex-1 items-center gap-1.5 text-sm text-muted"><CalendarClock className="h-4 w-4" /> {every(job.interval_minutes)}</span>}
        {admin && <Button size="sm" onClick={run} disabled={busy === 'run'}>{busy === 'run' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />} Run now</Button>}
      </div>
    </Card>
  )
}

export default function Automations() {
  const { user } = useAuth()
  const admin = ['admin', 'super_admin'].includes(user?.role)
  const [job, setJob] = useState('')
  const jobs = useAsync(() => automationApi.list(), [])
  const runs = useAsync(() => automationApi.runs({ limit: 40, ...(job ? { job } : {}) }), [job])
  const reload = () => { jobs.reload(); runs.reload() }

  return (
    <div className="animate-fadein space-y-6">
      <PageHeader title="Automations" subtitle="Built-in jobs that run inside the backend on a schedule: follow-up reminders, summaries, backups, security clean-up and model monitoring.">
        {jobs.data && <Badge tone={jobs.data.scheduler === 'running' ? 'green' : 'amber'}>Scheduler {jobs.data.scheduler}</Badge>}
        {jobs.data && <Badge tone={jobs.data.email === 'smtp' ? 'green' : 'amber'}>E-mail: {jobs.data.email === 'smtp' ? 'SMTP' : 'local outbox'}</Badge>}
      </PageHeader>
      {!admin && <p className="-mt-2 text-sm text-muted">Only administrators can change schedules or run jobs. Your own reminder and summary e-mails can be turned off in Settings → Notifications.</p>}
      {jobs.error && <ErrorAlert message={jobs.error} onRetry={jobs.reload} />}
      <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
        {jobs.loading && [0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-56" />)}
        {jobs.data?.jobs.map((j) => <JobCard key={j.key} job={j} admin={admin} onChanged={reload} />)}
      </div>
      <Card>
        <CardHeader icon={Workflow} title="Run log" subtitle="Most recent runs, scheduled and manual"
          action={(
            <select aria-label="Filter runs by job" className="input h-10 w-auto py-0" value={job} onChange={(e) => setJob(e.target.value)}>
              <option value="">All jobs</option>
              {jobs.data?.jobs.map((j) => <option key={j.key} value={j.key}>{j.title}</option>)}
            </select>
          )} />
        {runs.loading && <div className="p-5"><Skeleton className="h-40" /></div>}
        {runs.error && <div className="p-5"><ErrorAlert message={runs.error} onRetry={runs.reload} /></div>}
        {runs.data && !runs.data.length && <EmptyState icon={Clock} title="No runs yet" text="Jobs start a few minutes after the server starts. Admins can also run them now." />}
        {runs.data?.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead><tr className="text-left text-xs uppercase tracking-wider text-muted">
                <th scope="col" className="px-5 py-3 font-medium">Job</th><th scope="col" className="px-3 py-3 font-medium">Result</th>
                <th scope="col" className="px-3 py-3 font-medium">Trigger</th><th scope="col" className="px-3 py-3 font-medium">Started</th><th scope="col" className="px-5 py-3 text-right font-medium">Duration</th>
              </tr></thead>
              <tbody className="divide-y divide-line/70">
                {runs.data.map((r) => (
                  <tr key={r.id} className="hover:bg-subtle/60">
                    <td className="px-5 py-3 font-medium capitalize text-ink">{r.job_key.replaceAll('_', ' ')}</td>
                    <td className="max-w-md px-3 py-3"><span className="flex items-center gap-2 text-ink2"><StatusDot status={r.status} /><span className="truncate" title={r.summary}>{r.summary}</span></span></td>
                    <td className="px-3 py-3"><Badge tone={r.trigger === 'manual' ? 'accent' : 'neutral'}>{r.trigger}</Badge></td>
                    <td className="whitespace-nowrap px-3 py-3 text-muted">{fmtDate(r.started_at)}</td>
                    <td className="px-5 py-3 text-right tabular-nums text-muted">{r.duration_ms != null ? `${r.duration_ms} ms` : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  )
}
