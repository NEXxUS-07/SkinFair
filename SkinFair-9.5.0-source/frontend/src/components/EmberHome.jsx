import ScanArt from './ScanArt'
import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { BellRing, CalendarCheck, Camera, ClipboardCheck, ClipboardList, Eye, Layers, MapPinned, MessageSquare, ShieldCheck, Sparkles, Stethoscope } from 'lucide-react'
import AnalysisActions from './AnalysisActions'
import PredictionDrawer from './PredictionDrawer'
import { BarList, BigNum, Caption, Dial, DotBars, DotProgress, ECard, PillToggle, Toggle, TrendChip, TwoTone } from './EmberKit'
import { Skeleton } from './ui'
import { useAuth } from '../context/AuthContext'
import { useToast } from '../context/ToastContext'
import useAsync from '../hooks/useAsync'
import { useDashboard } from '../hooks/useMetrics'
import InView from './InView'
import { historyApi, mediaUrl, metricsApi, notificationApi } from '../utils/api'
import { CLASS_META, timeAgo } from '../utils/classes'
import { liveState, onLiveState, useLiveEvent } from '../utils/live'
import { instantAlertsOn, isNative, setInstantAlerts, startBackgroundCheck } from '../utils/native'
import { useUnread } from '../utils/unread'

const Body3D = lazy(() => import('./Body3D'))

const DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const first = (n) => (n || '').split(' ').filter((p) => !/^(dr|prof|mr|ms|mrs)\.?$/i.test(p))[0] || 'there'
const hello = () => { const h = new Date().getHours(); return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening' }
const RISK_DOT = { high: 'bg-red-500', medium: 'bg-amber-500', low: 'bg-emerald-500' }
const isoWeek = (d) => { const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())); const n = t.getUTCDay() || 7; t.setUTCDate(t.getUTCDate() + 4 - n); return Math.ceil(((t - new Date(Date.UTC(t.getUTCFullYear(), 0, 1))) / 864e5 + 1) / 7) }

function Welcome({ user, patient = false, children }) {
  return (
    <header className="relative isolate overflow-hidden rounded-[26px] bg-[#201c1a] p-6 text-white sm:px-8 sm:py-7" data-testid="ember-greeting">
      <div className="absolute inset-0 -z-10 bg-[radial-gradient(ellipse_at_right,#8c3618,transparent_65%)]">
        <div className="absolute inset-0 opacity-25 sm:opacity-100"><ScanArt /></div>
      </div>
      <div className="relative max-w-full sm:max-w-[60%]">
        <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-[.14em] text-[#ffb18f]">
          {patient ? <ShieldCheck size={16}/> : <Stethoscope size={16}/>}
          {patient ? 'Personal dashboard' : 'Clinical dashboard'}
        </div>
        <h1 className="my-3 break-words text-3xl font-bold tracking-tight sm:text-[36px]">{hello()}, {first(user?.full_name)}</h1>
        <div className="mt-5 flex flex-wrap gap-2">
          <Link to="/predict" className="inline-flex items-center gap-2 rounded-full bg-white px-5 py-3 text-sm font-bold text-black hover:bg-orange-100">
            <Camera size={17}/>{patient ? 'Check my skin' : 'New analysis'}
          </Link>
          {children}
        </div>
      </div>
    </header>
  )
}

function Shortcuts({ links }) {
  return <nav aria-label="Dashboard shortcuts" className="grid grid-cols-2 gap-3 xl:grid-cols-4" data-testid="ember-actions">
    {links.map(([path,Icon,label,value]) => (
      <Link key={path} to={path} className="flex items-center gap-2.5 rounded-2xl border border-line bg-surface p-3 text-sm font-bold text-ink transition hover:border-orange-400 sm:p-4">
        <span className="rounded-xl bg-orange-100 p-2 text-orange-800 dark:bg-orange-900/40 dark:text-orange-200"><Icon size={18}/></span>
        <span className="flex-1">{label}</span>
        {value != null && <span className="text-lg tabular-nums">{value}</span>}
      </Link>
    ))}
  </nav>
}
/** Live connection / instant alerts as a switch: on the phone it turns the instant alerts on or off. */
/** The "Instant alerts" switch; hidden when the admin turned it off for this role. */
function AlertToggle({ alerts }) {
  const { can } = useAuth()
  return can('instant_alerts') ? <Toggle dark on={alerts.on} onChange={alerts.change} label="Instant alerts" /> : null
}

function useAlertSwitch() {
  const toast = useToast()
  const [live, setLive] = useState(liveState())
  const [on, setOn] = useState(isNative ? instantAlertsOn() : liveState() === 'live')
  useEffect(() => onLiveState((s) => { setLive(s); if (!isNative) setOn(s === 'live') }), [])
  const change = async (v) => {
    if (!isNative) { toast.info(live === 'live' ? 'Live updates are on' : 'Connecting…', 'Messages and alerts arrive the moment they happen.'); return }
    setInstantAlerts(v); setOn(v)
    try { await startBackgroundCheck((await notificationApi.deviceToken()).token) } catch { /* applied at the next sign-in */ }
    toast.success(v ? 'Instant alerts on' : 'Instant alerts off', v ? 'Messages and alerts arrive at once, also with the app closed' : 'The phone checks about every 15 minutes instead')
  }
  return { on, change, live }
}

/** The last 7 days as dot columns, with the pill toggle and two-tone title (the reference's "Spending this week"). */
function WeekCard({ activity, title = 'Analyses', modes = [['total', 'All'], ['high', 'High-risk']], unit = 'analyses', fit = false }) {
  const [mode, setMode] = useState(modes[0][0])
  const days = useMemo(() => (activity || []).slice(-7).map((d) => {
    const dt = new Date(`${d.date}T12:00:00`)
    return { key: d.date, label: DAY[dt.getDay()], value: d[mode] || 0 }
  }), [activity, mode])
  const prev = (activity || []).slice(-14, -7).reduce((s, d) => s + (d[mode] || 0), 0)
  const total = days.reduce((s, d) => s + d.value, 0)
  const [pick, setPick] = useState(null)
  const sel = pick ?? (days.length ? days.reduce((b, d, i) => (d.value >= days[b].value ? i : b), 0) : 0)
  const change = prev ? ((total - prev) / prev) * 100 : total ? 100 : 0
  return (
    <section className={`space-y-4 ${fit ? 'lg:flex lg:min-h-0 lg:flex-1 lg:flex-col lg:gap-3 lg:space-y-0' : ''}`} data-testid="ember-week">
      <TwoTone a={title} b="this week" />
      <PillToggle value={mode} onChange={(m) => { setMode(m); setPick(null) }} options={modes} />
      <div className="flex items-end justify-between gap-3">
        <div><Caption>Total {mode === 'high' ? 'high-risk' : unit}</Caption><p className="text-[34px] font-extrabold leading-none tracking-tight text-ink"><BigNum value={total} decimals={0} /></p></div>
        <TrendChip value={change} label={`${Math.abs(Math.round(change))}% vs last week`} />
      </div>
      <ECard className={`!px-3 !pb-3 ${fit ? 'lg:flex lg:min-h-0 lg:flex-1 lg:flex-col lg:justify-end lg:overflow-hidden lg:!pt-9' : ''}`}>
        {days.length ? <DotBars data={days} pick={sel} onPick={setPick} rows={fit ? 7 : 11} /> : <Skeleton className="h-40" />}
        <div className="mt-3 flex justify-between px-1 text-[11px] text-muted"><span>Week {isoWeek(new Date())}</span><span>Avg {(total / 7).toFixed(1)} / day</span></div>
      </ECard>
    </section>
  )
}

/** Recent activity rows (photo, condition, who and when, the confidence on the right). */
function Activity({ items, onOpen, loading, to = '/history' }) {
  return (
    <section data-testid="ember-recent" className="rounded-[24px] border border-line bg-surface p-4 sm:p-5">
      <div className="mb-2 flex items-baseline justify-between"><h3 className="text-[21px] font-bold tracking-tight text-ink">Recent activity</h3><Link to={to} className="text-[13px] text-muted">See all</Link></div>
      <ECard className="!p-0 !shadow-none divide-y divide-line">
        {loading ? <Skeleton className="m-2 h-14" /> : !items.length ? <p className="p-4 text-center text-sm text-muted">No analyses yet.</p> : items.map((p) => (
          <button key={p.id} type="button" onClick={() => onOpen(p)} className="flex w-full items-center gap-3 py-3 text-left hover:bg-subtle active:bg-subtle">
            <img src={mediaUrl(p.image_url)} alt="" className="h-11 w-11 flex-none rounded-xl object-cover" loading="lazy" />
            <span className="min-w-0 flex-1"><span className="block truncate text-[14.5px] font-semibold text-ink">{CLASS_META[p.predicted_class]?.name || p.class_name}</span>
              <span className="block truncate text-[12px] text-muted">{[p.patient_ref, p.lesion_site].filter(Boolean).join(' · ') || 'Skin check'} · {timeAgo(p.created_at)}</span></span>
            <span className="flex flex-none items-center gap-1.5 text-[14px] font-bold tabular-nums text-ink"><span className={`h-2 w-2 rounded-full ${RISK_DOT[p.risk_level || CLASS_META[p.predicted_class]?.risk] || 'bg-slate-400'}`} />{Math.round((p.confidence || 0) * 100)}%</span>
          </button>
        ))}
      </ECard>
    </section>
  )
}

/** Staff home on phones in the Ember look. */
export function EmberStaffHome() {
  const { user, can } = useAuth()
  const { data, loading, reload } = useDashboard(user?.id)
  const today = useAsync(() => metricsApi.today().catch(() => null), [], user?.id ? `today_${user.id}` : '')
  useLiveEvent(['prediction.', 'records.', 'appointment.', 'case.message'], () => { reload(); setTimeout(today.reload, 800) })
  const { total: unread } = useUnread()
  const alerts = useAlertSwitch()
  const [open, setOpen] = useState(null)
  const [hide, setHide] = useState(false)
  const t = today.data || {}
  const acc = data?.model_accuracy != null ? data.model_accuracy * 100 : null
  const reviewsDone = data ? Math.max(0, (data.total_predictions || 0) - (t.reviews_waiting || 0)) : 0
  const reviewShare = data?.total_predictions ? reviewsDone / data.total_predictions : 0
  const counts = (data?.class_distribution || []).filter((c) => c.predicted).sort((a, b) => b.predicted - a.predicted)
  const total = counts.reduce((s, c) => s + c.predicted, 0)
  const todayRows = [['New analyses', t.analyses_today, '/history'], ['Check-ups today', t.checkups_today, '/appointments'], ['Check-up requests', t.checkup_requests, '/appointments'], ['Unread messages', t.unread_messages ?? unread, '/messages'], ['High risk waiting', t.high_risk_waiting, '/reviews']]
  return (

    <div className="space-y-4" data-testid="ember-home">
      <Welcome user={user}>
        {can?.('full_dashboard') !== false && <Link to="/overview" className="rounded-full border border-white/40 px-5 py-3 text-sm font-bold hover:bg-white/10" data-testid="ember-full">Full dashboard</Link>}
      </Welcome>
      <Shortcuts links={[
        ['/reviews', ClipboardCheck, 'Reviews waiting', t.reviews_waiting],
        ['/appointments', CalendarCheck, 'Check-ups today', t.checkups_today],
        ['/messages', MessageSquare, 'Messages', t.unread_messages ?? unread],
        ['/history', Layers, 'History', data?.total_predictions],
      ]}/>
      <div className="grid items-start gap-4 lg:grid-cols-[1.45fr_1fr]">
        <div className="min-w-0 space-y-4">
        <Activity items={(data?.recent_predictions || []).slice(0, 3)} loading={loading} onOpen={setOpen} />
        <ECard className="flex-none !px-5 !py-4" data-testid="ember-today">
          <div className="flex items-baseline justify-between gap-2">
            <h3 className="text-[22px] font-extrabold tracking-tight text-ink">Today</h3>
            <span className="text-[13px] font-bold text-muted">{new Date().toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'short' })}</span>
          </div>
          <ul className="mt-2 grid grid-cols-1 divide-y divide-line">
            {todayRows.map(([l, v, to]) => (
              <li key={l}><Link to={to} className="ember-today-row flex items-center justify-between py-[7px] text-[14px]"><span className="font-bold text-ink">{l}</span><span className="flex items-center gap-2 text-[15px] font-extrabold tabular-nums text-ink">{v ?? 0}<span className={`h-1.5 w-1.5 rounded-full ${v > 0 ? 'bg-[#FF4F1A]' : 'bg-transparent'}`} /></span></Link></li>
            ))}
          </ul>
        </ECard>
        <WeekCard activity={data?.activity} />
        <ECard dark className="flex-none !p-5 lg:!py-4" data-testid="ember-top">
          <div className="mb-3 flex items-center justify-between"><h3 className="text-[21px] font-extrabold italic tracking-tight">Top conditions</h3><Sparkles className="h-4 w-4 text-white/50" /></div>
          {counts.length ? <BarList items={counts.slice(0, 2).map((c) => ({ label: CLASS_META[c.class]?.name || c.name, value: c.predicted, total }))} /> : <p className="text-sm font-semibold text-white/60">No analyses yet.</p>}
        </ECard>

        </div>
        <div className="min-w-0 space-y-4">
        {can?.('body_map') !== false && (
          <ECard className="flex flex-col overflow-hidden !p-0 lg:min-h-[220px] lg:flex-1" data-testid="ember-body3d">
            <div className="flex flex-none items-center justify-between px-5 pb-2 pt-4"><TwoTone a="Body map" b="in 3D" className="!text-[22px]" /><span className="rounded-full bg-[#111] px-2.5 py-1 text-[11px] font-bold text-white dark:bg-white dark:text-black">{(data?.body_sites || []).reduce((n, x) => n + (x.count || 0), 0)} spots</span></div>
            <div className="ember-3d h-[460px] min-h-0 px-2 pb-3 sm:h-[500px] lg:h-[430px] lg:flex-none">
              <InView className="h-full" placeholder={<Skeleton className="h-full min-h-[300px] rounded-3xl" />}>
                <Suspense fallback={<Skeleton className="m-2 h-[300px] rounded-3xl" />}>
                  <Body3D sites={data?.body_sites} latestSite={data?.recent_predictions?.[0]?.lesion_site} height="h-[340px] lg:h-full" startLayer="avatar" fill />
                </Suspense>
              </InView>
            </div>
          </ECard>
        )}
        <ECard dark className="relative flex-none overflow-hidden !p-5 lg:!py-4" data-testid="ember-balance">
          <div className="pointer-events-none absolute -right-16 -top-20 h-56 w-56 rounded-full bg-[#FF4F1A]/20 blur-3xl" />
          <div className="relative flex items-center justify-between">
            <Caption dark className="flex items-center gap-1.5">Model accuracy <button type="button" aria-label={hide ? 'Show' : 'Hide'} onClick={() => setHide((h) => !h)}><Eye className="h-3.5 w-3.5" /></button></Caption>
            <span className="rounded-full bg-white/10 px-2.5 py-1 text-[11px] font-bold ring-1 ring-white/15">AI · {data?.classes_covered ?? 7} classes</span>
          </div>
          <p className="relative mt-2 text-[44px] font-extrabold leading-none tracking-tight lg:text-[40px]">{hide ? '••••' : <BigNum value={acc} decimals={1} suffix="%" />}</p>
          <div className="relative mt-3"><TrendChip dark value={data?.trend_pct} label={`${data?.trend_pct >= 0 ? '+' : ''}${Math.round(data?.trend_pct || 0)}% analyses this week`} /></div>
          <div className="relative mt-5 flex items-center justify-between lg:mt-4">
            <span className="text-[12px] font-semibold tracking-[.2em] text-white/60">···· {data?.patients ?? 0} patients</span>
            <AlertToggle alerts={alerts} />
          </div>
        </ECard>
        <div className="grid grid-cols-2 gap-3 lg:min-h-0 lg:flex-1">
          <ECard className="flex flex-col items-center justify-center !py-5 lg:!py-3" data-testid="ember-dial">
            <div className="ember-dialbox"><Dial value={reviewShare} size={132} icon={Stethoscope} /></div>
            <Caption className="mt-2 font-bold">Reviewed · {Math.round(reviewShare * 100)}%</Caption>
          </ECard>
          <div className="grid gap-3 lg:grid-rows-2">
            <Link to="/reviews" className="block lg:min-h-0"><ECard className="h-full !p-4 lg:!py-3">
              <Caption className="font-bold">Reviews waiting</Caption>
              <p className="mt-0.5 text-[24px] font-extrabold leading-tight text-ink"><BigNum value={t.reviews_waiting ?? 0} /></p>
              <div className="mt-2"><DotProgress value={t.reviews_waiting ? (t.high_risk_waiting || 0) / t.reviews_waiting : 0} n={18} /></div>
              <p className="mt-1.5 text-[11px] font-semibold text-muted">{t.high_risk_waiting || 0} high risk</p>
            </ECard></Link>
            <ECard dark className="flex flex-col justify-center !p-4 lg:!py-3">
              <Caption dark className="font-bold">{isNative ? 'Instant alerts' : 'Live updates'}</Caption>
              <div className="mt-1 flex items-center justify-between"><p className="text-[19px] font-extrabold">{alerts.on ? 'Active' : 'Off'}</p><AlertToggle alerts={alerts} /></div>
            </ECard>
          </div>
        </div>
      </div>
      </div>
      {open && <PredictionDrawer item={open} onClose={() => setOpen(null)} />}
    </div>
  )
}

/** Patient home on phones in the Ember look. */
export function EmberPatientHome() {
  const { user, can } = useAuth()
  const { data, loading, reload } = useAsync(() => historyApi.list({ page: 1, page_size: 50 }), [], user?.id ? `phome_${user.id}` : '')
  useLiveEvent(['prediction.', 'lesion.'], () => reload())
  const { total: unread } = useUnread()
  const alerts = useAlertSwitch()
  const [open, setOpen] = useState(null)
  const items = data?.items || []
  const last = items[0]
  const days = last ? Math.floor((Date.now() - new Date(last.created_at)) / 864e5) : null
  const risk = last ? CLASS_META[last.predicted_class]?.risk : null
  const activity = useMemo(() => {
    const out = []
    for (let i = 13; i >= 0; i -= 1) {
      const d = new Date(Date.now() - i * 864e5).toISOString().slice(0, 10)
      const of = items.filter((p) => String(p.created_at).slice(0, 10) === d)
      out.push({ date: d, total: of.length, high: of.filter((p) => CLASS_META[p.predicted_class]?.risk === 'high').length })
    }
    return out
  }, [items])
  // the body map's spots: the patient's checks grouped by body site
  const patientSites = useMemo(() => Object.values(items.reduce((m, p) => {
    if (!p.lesion_site) return m
    const r = m[p.lesion_site] || (m[p.lesion_site] = { site: p.lesion_site, count: 0, max_risk: 'low' })
    r.count += 1
    const k = CLASS_META[p.predicted_class]?.risk
    if (k === 'high' || (k === 'medium' && r.max_risk === 'low')) r.max_risk = k
    return m
  }, {})), [items])
  const byClass = Object.entries(items.reduce((m, p) => ({ ...m, [p.predicted_class]: (m[p.predicted_class] || 0) + 1 }), {})).sort((a, b) => b[1] - a[1])
  return (

    <div className="space-y-4" data-testid="ember-home">
      <Welcome user={user} patient>
        <Link to="/care" className="rounded-full border border-white/40 px-5 py-3 text-sm font-bold hover:bg-white/10">Find care</Link>
      </Welcome>
      <Shortcuts links={[
        ['/history', ClipboardList, 'My checks', data?.total],
        ['/appointments', CalendarCheck, 'Check-ups'],
        ['/messages', MessageSquare, 'Messages', unread],
        ['/care', MapPinned, 'Nearby clinics'],
      ]}/>
      <div className="grid items-start gap-4 lg:grid-cols-[1.45fr_1fr]">
        <div className="min-w-0 space-y-4">
      <Activity items={items.slice(0, 4)} loading={loading} onOpen={setOpen} />
      {last && <AnalysisActions id={last.id} ownerId={last.owner_id} ownerName={user?.full_name} summary={CLASS_META[last.predicted_class]?.name} />}
      <div className="grid grid-cols-2 gap-3">
        <ECard className="flex flex-col items-center justify-center !py-5" data-testid="ember-dial">
          <Dial value={days == null ? 0 : Math.min(1, days / 30)} size={140} icon={ShieldCheck} />
          <Caption className="mt-3">{days == null ? 'Monthly check' : `${days} of 30 days`}</Caption>
        </ECard>
        <div className="grid gap-3">
          <Link to="/predict"><ECard className="!p-4">
            <Caption>Next self-check</Caption>
            <p className="mt-0.5 text-[20px] font-extrabold leading-tight text-ink">{days == null ? 'Today' : days >= 30 ? 'Due now' : `in ${30 - days} days`}</p>
            <div className="mt-2"><DotProgress value={days == null ? 0 : Math.min(1, days / 30)} n={18} /></div>
          </ECard></Link>
          <ECard dark className="!p-4">
            <Caption dark>{isNative ? 'Instant alerts' : 'Live updates'}</Caption>
            <div className="mt-1 flex items-center justify-between"><p className="text-[19px] font-bold">{alerts.on ? 'Active' : 'Off'}</p><AlertToggle alerts={alerts} /></div>
          </ECard>
        </div>
      </div>
      <WeekCard activity={activity} title="Checks" unit="checks" />

        </div>
        <div className="min-w-0 space-y-4">
      {can?.('body_map') !== false && (
        <ECard className="overflow-hidden !p-0" data-testid="ember-body3d">
          <div className="flex items-center justify-between px-5 pt-4"><TwoTone a="Body map" b="in 3D" className="!text-[22px]" /><span className="rounded-full bg-[#111] px-2.5 py-1 text-[11px] font-bold text-white dark:bg-white dark:text-black">{(patientSites || []).reduce((n, x) => n + (x.count || 0), 0) || (patientSites || []).length} spots</span></div>
          <Suspense fallback={<Skeleton className="m-4 h-[340px] rounded-3xl" />}>
            <InView placeholder={<Skeleton className="h-[360px] rounded-3xl" />}>
            <Body3D sites={patientSites} latestSite={last?.lesion_site} height="h-[360px] xl:h-[400px]" startLayer="avatar" />
            </InView>
          </Suspense>
        </ECard>
      )}
      <ECard dark className="relative overflow-hidden !p-5" data-testid="ember-balance">
        <div className="pointer-events-none absolute -right-16 -top-20 h-56 w-56 rounded-full bg-[#FF4F1A]/20 blur-3xl" />
        <div className="relative flex items-center justify-between">
          <Caption dark>Recent skin checks</Caption>
          {last && <span className="flex items-center gap-1.5 rounded-full bg-white/10 px-2.5 py-1 text-[11px] font-bold ring-1 ring-white/15"><span className={`h-1.5 w-1.5 rounded-full ${RISK_DOT[risk] || 'bg-slate-400'}`} />{risk === 'high' ? 'See a doctor' : risk === 'medium' ? 'Have it checked' : 'Discuss with a clinician'}</span>}
        </div>
        <p className="relative mt-2 text-[44px] font-extrabold leading-none tracking-tight"><BigNum value={items.length} /></p>
        <div className="relative mt-3"><TrendChip dark value={1} label={last ? `Last: ${CLASS_META[last.predicted_class]?.name}` : 'Take your first check'} /></div>
        <div className="relative mt-6 flex items-center justify-between">
          <span className="text-[12px] tracking-[.2em] text-white/50">···· {last ? timeAgo(last.created_at) : 'no checks yet'}</span>
          <AlertToggle alerts={alerts} />
        </div>
      </ECard>
      <ECard dark className="!p-5" data-testid="ember-top">
        <div className="mb-4 flex items-center justify-between"><h3 className="text-[22px] font-extrabold italic tracking-tight">My results</h3><MapPinned className="h-4 w-4 text-white/50" /></div>
        {byClass.length ? <BarList items={byClass.slice(0, 3).map(([c, n]) => ({ label: CLASS_META[c]?.name || c, value: n, total: items.length }))} /> : <p className="text-sm text-white/50">Your results show here after the first check.</p>}
        <div className="mt-4 flex flex-wrap gap-2">
          <Link to="/care" className="rounded-full bg-white/10 px-3 py-1 text-[12px] font-semibold text-white/80">Find a doctor</Link>
          <Link to="/appointments" className="rounded-full bg-white/10 px-3 py-1 text-[12px] font-semibold text-white/80">Book a check-up</Link>
          <span className="flex items-center gap-1 rounded-full bg-white/10 px-3 py-1 text-[12px] font-semibold text-white/80"><BellRing className="h-3 w-3" /> {alerts.on ? 'Alerts on' : 'Alerts off'}</span>
        </div>
      </ECard>
      </div>

      </div>
      {open && <PredictionDrawer item={open} onClose={() => setOpen(null)} />}
    </div>
  )
}
