import { Link } from 'react-router-dom'
import { Activity, AlertTriangle, Bug, ClipboardCheck, Cpu, HardDrive, Microscope, ScanSearch, ShieldAlert, Smartphone, Stethoscope, UserCheck, Users } from 'lucide-react'
import { Card, CardHeader, Skeleton } from '../../components/ui'
import useAsync from '../../hooks/useAsync'
import { useLiveEvent } from '../../utils/live'
import api from '../../utils/api'
import { CLASS_META, fmtDate } from '../../utils/classes'

const TONES = {
  green: 'from-emerald-500/15 to-emerald-500/5 text-emerald-700 dark:text-emerald-300',
  blue: 'from-sky-500/15 to-sky-500/5 text-sky-700 dark:text-sky-300',
  amber: 'from-amber-500/20 to-amber-500/5 text-amber-700 dark:text-amber-300',
  red: 'from-red-500/15 to-red-500/5 text-red-700 dark:text-red-300',
  violet: 'from-violet-500/15 to-violet-500/5 text-violet-700 dark:text-violet-300',
}

function Tile({ icon: Icon, label, value, sub, tone = 'green', to }) {
  const body = (
    <div className={`admin-tile h-full rounded-2xl bg-gradient-to-br p-3 ring-1 sm:rounded-3xl sm:p-4 ring-black/[.04] transition hover:-translate-y-0.5 hover:shadow-pop dark:ring-white/10 ${TONES[tone]}`}>
      <div className="flex items-start justify-between gap-3">
        <span className="admin-tile-icon flex h-8 w-8 flex-none items-center justify-center rounded-xl bg-white/70 shadow-sm sm:h-9 sm:w-9 sm:rounded-2xl dark:bg-white/10"><Icon className="h-4 w-4" /></span>
        <span className="truncate text-2xl font-extrabold tabular-nums text-ink sm:text-[28px]">{value ?? '—'}</span>
      </div>
      <p className="mt-2 text-sm font-bold leading-snug text-ink">{label}</p>
      {sub && <p className="line-clamp-1 text-xs text-ink2" title={sub}>{sub}</p>}
    </div>
  )
  return to ? <Link to={to} className="block h-full">{body}</Link> : body
}

/** The admin panel's home page: everything that needs attention, at a glance. */
export default function Overview() {
  const { data: d, loading, reload } = useAsync(() => api.get('/admin/overview').then((r) => r.data), [])
  useLiveEvent(['prediction.create', 'analysis.', 'device.request', 'app.crash', 'presence', 'user.created'], () => { clearTimeout(window.__sfOv); window.__sfOv = setTimeout(reload, 800) })
  if (loading && !d) return <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">{Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="h-36 rounded-3xl" />)}</div>
  if (!d) return null
  const eng = d.engine
  return (
    <div className="space-y-4 lg:flex lg:h-[calc(100dvh-150px)] lg:min-h-[520px] lg:flex-col lg:space-y-0 lg:gap-4" data-testid="admin-overview">
      <div className="grid flex-none grid-cols-2 gap-3 xl:grid-cols-4">
        <Tile icon={Users} label="People" value={d.users.total} sub={`${d.users.online} online now · ${d.users.new_week} new this week`} tone="blue" to="/admin/users" />
        <Tile icon={ScanSearch} label="Analyses today" value={d.analyses.today} sub={`${d.analyses.week} this week · ${d.analyses.total} in all`} to="/admin/analyses" />
        <Tile icon={Stethoscope} label="Reviews waiting" value={d.waiting.reviews} sub="Lesion analyses no doctor has reviewed yet" tone={d.waiting.reviews ? 'amber' : 'green'} to="/reviews" />
        <Tile icon={Smartphone} label="Phones waiting" value={d.waiting.phones} sub="New phones to approve" tone={d.waiting.phones ? 'amber' : 'green'} to="/admin/phones" />
        <Tile icon={Bug} label="App errors (7 days)" value={d.problems.crashes_week} sub="Pages that crashed for someone" tone={d.problems.crashes_week ? 'red' : 'green'} to="/admin/logs" />
        <Tile icon={Microscope} label="Dermoscopic overrides" value={d.problems.overrides_week} sub="Photo check overridden (7 days)" tone={d.problems.overrides_week ? 'violet' : 'green'} to="/audit" />
        <Tile icon={ShieldAlert} label="Failed sign-ins" value={d.problems.failed_signins_week} sub="Last 7 days" tone={d.problems.failed_signins_week > 10 ? 'red' : 'green'} to="/admin/activity" />
        <Tile icon={Cpu} label="Analysis engine" value={eng.ready ? 'Ready' : eng.loading ? 'Loading' : 'Problem'} sub={eng.error || `Version ${d.version}`} tone={eng.ready ? 'green' : eng.loading ? 'amber' : 'red'} to="/admin/system" />
      </div>
      <div className="grid gap-4 lg:min-h-0 lg:flex-1 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Card className="lg:flex lg:min-h-0 lg:flex-col">
          <CardHeader icon={Activity} title="Latest analyses" subtitle="Lesion and skin-photo analyses, newest first" />
          {d.recent.length ? (
            <ul className="divide-y divide-line lg:min-h-0 lg:flex-1 lg:overflow-y-auto">{d.recent.map((r) => (
              <li key={`${r.kind}${r.id}`}><Link to={r.link} className="flex items-center gap-3 px-5 py-2.5 hover:bg-subtle">
                <span className={`flex h-9 w-9 flex-none items-center justify-center rounded-xl ${r.kind === 'lesion' ? 'bg-sky-500/10 text-sky-600' : 'bg-emerald-500/10 text-emerald-600'}`}>{r.kind === 'lesion' ? <Microscope className="h-4 w-4" /> : <ScanSearch className="h-4 w-4" />}</span>
                <span className="min-w-0 flex-1"><span className="block truncate font-semibold text-ink">{CLASS_META[r.title]?.full || r.title}</span>
                  <span className="text-xs text-muted">{r.kind === 'lesion' ? 'Mole / dermoscopy' : 'Skin photo'} · {fmtDate(r.at)}</span></span>
              </Link></li>
            ))}</ul>
          ) : <p className="px-5 py-6 text-sm text-muted">No analyses yet.</p>}
        </Card>
        <div className="space-y-4 lg:overflow-y-auto">
          <Card className="p-4">
            <p className="flex items-center gap-2 font-bold text-ink"><HardDrive className="h-4 w-4 text-accent" /> Storage</p>
            <div className="mt-3 h-2.5 overflow-hidden rounded-full bg-subtle"><div className={`h-full rounded-full ${d.disk.used_pct > 90 ? 'bg-red-500' : d.disk.used_pct > 75 ? 'bg-amber-500' : 'bg-emerald-500'}`} style={{ width: `${d.disk.used_pct}%` }} /></div>
            <p className="mt-2 text-sm text-ink2">{d.disk.free_gb} GB free ({100 - d.disk.used_pct}%)</p>
            {d.disk.used_pct > 90 && <p className="mt-2 flex gap-1.5 text-xs font-semibold text-red-600 dark:text-red-400"><AlertTriangle className="h-3.5 w-3.5" /> Almost full: make a backup and free some space.</p>}
          </Card>
          <Card className="p-4">
            <p className="font-bold text-ink">Quick actions</p>
            <div className="mt-3 grid grid-cols-2 gap-2 text-sm font-semibold">
              {[['/admin/users', UserCheck, 'Add a user'], ['/admin/phones', Smartphone, 'Approve phones'], ['/admin/backups', HardDrive, 'Make a backup'], ['/admin/security', ClipboardCheck, 'Security check']].map(([to, I, l]) => (
                <Link key={to} to={to} className="flex items-center gap-2 rounded-2xl bg-subtle px-3 py-2.5 text-ink hover:bg-line/60"><I className="h-4 w-4 text-accent" /> {l}</Link>
              ))}
            </div>
          </Card>
        </div>
      </div>
    </div>
  )
}
