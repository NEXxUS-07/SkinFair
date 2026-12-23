import HomeQuick from './HomeQuick'
import UVCard from './UVCard'
import ShutdownButton from './ShutdownButton'
import { syncNextCheck } from '../utils/widget'
import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { BellRing, CalendarCheck, Camera, ClipboardCheck, ClipboardList, Eye, Layers, MapPinned, MessageSquare, Plus, ShieldCheck, Sparkles, Stethoscope } from 'lucide-react'
import Avatar from './Avatar'
import AnalysisActions from './AnalysisActions'
import PredictionDrawer from './PredictionDrawer'
import { BarList, BigNum, Caption, Dial, DotBars, DotProgress, ECard, PillToggle, QuickAction, Toggle, TrendChip, TwoTone } from './EmberKit'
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
import { parseTime } from '../utils/clock'
import { skinLabel } from '../utils/conditions'

const Body3D = lazy(() => import('./Body3D'))

const DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const first = (n) => (n || '').split(' ').filter((p) => !/^(dr|prof|mr|ms|mrs)\.?$/i.test(p))[0] || 'there'
const hello = () => { const h = new Date().getHours(); return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening' }
const RISK_DOT = { high: 'bg-red-500', medium: 'bg-amber-500', low: 'bg-emerald-500' }
const isoWeek = (d) => { const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())); const n = t.getUTCDay() || 7; t.setUTCDate(t.getUTCDate() + 4 - n); return Math.ceil(((t - new Date(Date.UTC(t.getUTCFullYear(), 0, 1))) / 864e5 + 1) / 7) }

/** Greeting row: avatar, "Good morning" and the name. */
function Greeting({ user }) {
  return (
    <div className="flex items-center gap-3" data-testid="ember-greeting">
      <Avatar name={user?.full_name} src={user?.avatar_url} size="h-11 w-11" />
      <div className="min-w-0"><p className="text-[12px] font-medium text-muted">{hello()}</p><p className="truncate text-[17px] font-bold leading-tight text-ink">{user?.full_name || 'Welcome'}</p></div>
    </div>
  )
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
    <section className={`space-y-4 ${fit ? 'xl:flex xl:min-h-[340px] xl:flex-1 xl:flex-col xl:gap-3 xl:space-y-0' : ''}`} data-testid="ember-week">
      <TwoTone a={title} b="this week" />
      <PillToggle value={mode} onChange={(m) => { setMode(m); setPick(null) }} options={modes} />
      <div className="flex items-end justify-between gap-3">
        <div><Caption>Total {mode === 'high' ? 'high-risk' : unit}</Caption><p className="text-[34px] font-extrabold leading-none tracking-tight text-ink"><BigNum value={total} decimals={0} /></p></div>
        <TrendChip value={change} label={`${Math.abs(Math.round(change))}% vs last week`} />
      </div>
      <ECard className={`!px-3 !pb-3 ${fit ? 'xl:flex xl:min-h-0 xl:flex-1 xl:flex-col xl:justify-end xl:overflow-hidden xl:!pt-9' : ''}`}>
        {days.length ? <DotBars data={days} pick={sel} onPick={setPick} rows={fit ? 7 : 11} /> : <Skeleton className="h-40" />}
        <div className="mt-3 flex justify-between px-1 text-[11px] text-muted"><span>Week {isoWeek(new Date())}</span><span>Avg {(total / 7).toFixed(1)} / day</span></div>
      </ECard>
    </section>
  )
}

/** 9.13: lesion analyses and skin-photo analyses together, newest first */
const mergeRecent = (d) => [...(d?.recent_predictions || []), ...(d?.recent_skin || [])]
  .sort((a, b) => parseTime(b.created_at) - parseTime(a.created_at))

/** Recent activity rows (photo, condition, who and when, the confidence on the right). */
function Activity({ items, onOpen, loading, to = '/history' }) {
  return (
    <section data-testid="ember-recent">
      <div className="mb-2 flex items-baseline justify-between"><h3 className="text-[17px] font-bold text-ink">Recent activity</h3><Link to={to} className="text-[13px] text-muted">See all</Link></div>
      <ECard className="!p-2">
        {loading ? <Skeleton className="m-2 h-14" /> : !items.length ? <p className="p-4 text-center text-sm text-muted">No analyses yet.</p> : items.map((p) => p.kind === 'skin' ? (
          <Link key={p.id} to={`/skin-analysis/${p.id}`} className="flex w-full items-center gap-3 rounded-2xl p-2 text-left active:bg-subtle">
            {p.image_url ? <img src={mediaUrl(p.image_url)} alt="" className="h-11 w-11 flex-none rounded-xl object-cover" loading="lazy" /> : <span className="h-11 w-11 flex-none rounded-xl bg-subtle" />}
            <span className="min-w-0 flex-1"><span className="block truncate text-[14.5px] font-semibold text-ink">{(p.confidence ?? 1) < 0.3 ? 'Not sure: see a doctor' : skinLabel(p.top_condition) || 'Skin photo'}</span>
              <span className="block truncate text-[12px] text-muted">{[p.user_name, 'Skin photo'].filter(Boolean).join(' · ')} · {timeAgo(p.created_at)}</span></span>
            <span className="flex-none text-[14px] font-bold tabular-nums text-ink">{Math.round((p.confidence || 0) * 100)}%</span>
          </Link>
        ) : (
          <button key={p.id} type="button" onClick={() => onOpen(p)} className="flex w-full items-center gap-3 rounded-2xl p-2 text-left active:bg-subtle">
            <img src={mediaUrl(p.image_url)} alt="" className="h-11 w-11 flex-none rounded-xl object-cover" loading="lazy" />
            <span className="min-w-0 flex-1"><span className="block truncate text-[14.5px] font-semibold text-ink">{CLASS_META[p.predicted_class]?.name || p.class_name}</span>
              <span className="block truncate text-[12px] text-muted">{[p.patient_ref, p.user_name, p.lesion_site].filter(Boolean).join(' · ') || 'Skin check'} · {timeAgo(p.created_at)}</span></span>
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
  useEffect(() => { syncNextCheck() }, [])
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
    // phones: one column that scrolls; computers: three columns fitted to the window (no page scrolling)
    <div className="ember-fit animate-fadein space-y-5 md:grid md:grid-cols-2 md:items-start md:gap-5 md:space-y-0 xl:h-[calc(100dvh-13rem)] xl:min-h-[540px] xl:grid-cols-[repeat(3,minmax(0,1fr))] xl:items-stretch xl:gap-5" data-testid="ember-home">
      <div className="no-scrollbar space-y-5 xl:-mx-2 xl:flex xl:min-h-0 xl:flex-col xl:gap-4 xl:space-y-0 xl:overflow-y-auto xl:overscroll-contain xl:px-2 xl:pb-2" data-testid="ember-col1">
        <div className="flex min-w-0 items-center justify-between gap-3">
          <Greeting user={user} />
          <div className="flex flex-none items-center gap-2">
          {['admin', 'super_admin'].includes(user?.role) && <ShutdownButton />}
          {can?.('full_dashboard') !== false && <Link to="/overview" className="hidden flex-none rounded-full bg-[#111] px-4 py-2 text-[12.5px] font-bold text-white shadow-sm dark:bg-white dark:text-black xl:block" data-testid="ember-full">Full dashboard</Link>}
          </div>
        </div>
        <HomeQuick className="xl:flex-none" />
        <UVCard className="xl:flex-none" />

        {/* black "balance" card: the model's accuracy */}
        <ECard dark className="relative flex-none overflow-hidden !p-5 xl:!py-4" data-testid="ember-balance">
          <div className="pointer-events-none absolute -right-16 -top-20 h-56 w-56 rounded-full bg-ember/20 blur-3xl" />
          <div className="relative flex items-center justify-between">
            <Caption dark className="flex items-center gap-1.5">Model accuracy <button type="button" aria-label={hide ? 'Show' : 'Hide'} onClick={() => setHide((h) => !h)}><Eye className="h-3.5 w-3.5" /></button></Caption>
            <span className="rounded-full bg-white/10 px-2.5 py-1 text-[11px] font-bold ring-1 ring-white/15">AI · {data?.classes_covered ?? 7} classes</span>
          </div>
          <p className="relative mt-2 text-[44px] font-extrabold leading-none tracking-tight xl:text-[40px]">{hide ? '••••' : <BigNum value={acc} decimals={1} suffix="%" />}</p>
          <div className="relative mt-3"><TrendChip dark value={data?.trend_pct} label={`${data?.trend_pct >= 0 ? '+' : ''}${Math.round(data?.trend_pct || 0)}% analyses this week`} /></div>
          <div className="relative mt-5 flex items-center justify-between xl:mt-4">
            <span className="text-[12px] font-semibold tracking-[.2em] text-white/60">···· {data?.patients ?? 0} patients</span>
            <AlertToggle alerts={alerts} />
          </div>
        </ECard>

        <div className="grid flex-none grid-cols-4 gap-2.5" data-testid="ember-actions">
          <QuickAction to="/predict" icon={Plus} label="Analyse" primary />
          <QuickAction to="/reviews" icon={ClipboardCheck} label="Review" badge={t.reviews_waiting} />
          <QuickAction to="/messages" icon={MessageSquare} label="Messages" badge={unread} />
          <QuickAction to="/history" icon={Layers} label="History" />
        </div>

        <div className="grid grid-cols-2 gap-3 xl:min-h-[190px] xl:flex-1">
          <ECard className="flex flex-col items-center justify-center !py-5 xl:!py-3" data-testid="ember-dial">
            <div className="ember-dialbox"><Dial value={reviewShare} size={132} icon={Stethoscope} /></div>
            <Caption className="mt-2 font-bold">Reviewed · {Math.round(reviewShare * 100)}%</Caption>
          </ECard>
          <div className="grid gap-3 xl:grid-rows-2">
            <Link to="/reviews" className="block xl:min-h-0"><ECard className="h-full !p-4 xl:!py-3">
              <Caption className="font-bold">Reviews waiting</Caption>
              <p className="mt-0.5 text-[24px] font-extrabold leading-tight text-ink"><BigNum value={t.reviews_waiting ?? 0} /></p>
              <div className="mt-2"><DotProgress value={t.reviews_waiting ? (t.high_risk_waiting || 0) / t.reviews_waiting : 0} n={18} /></div>
              <p className="mt-1.5 text-[11px] font-semibold text-muted">{t.high_risk_waiting || 0} high risk</p>
            </ECard></Link>
            <ECard dark className="flex flex-col justify-center !p-4 xl:!py-3">
              <Caption dark className="font-bold">{isNative ? 'Instant alerts' : 'Live updates'}</Caption>
              <div className="mt-1 flex items-center justify-between"><p className="text-[19px] font-extrabold">{alerts.on ? 'Active' : 'Off'}</p><AlertToggle alerts={alerts} /></div>
            </ECard>
          </div>
        </div>
      </div>

      <div className="no-scrollbar space-y-5 xl:-mx-2 xl:flex xl:min-h-0 xl:flex-col xl:gap-4 xl:space-y-0 xl:overflow-y-auto xl:overscroll-contain xl:px-2 xl:pb-2" data-testid="ember-col2">
        <Activity items={mergeRecent(data).slice(0, 4)} loading={loading} onOpen={setOpen} />
        <WeekCard activity={data?.activity} fit />
        <ECard dark className="flex-none !p-5 xl:!py-4" data-testid="ember-top">
          <div className="mb-3 flex items-center justify-between"><h3 className="text-[21px] font-extrabold italic tracking-tight">Top conditions</h3><Sparkles className="h-4 w-4 text-white/50" /></div>
          {counts.length ? <BarList items={counts.slice(0, 2).map((c) => ({ label: CLASS_META[c.class]?.name || c.name, value: c.predicted, total }))} /> : <p className="text-sm font-semibold text-white/60">No analyses yet.</p>}
        </ECard>
      </div>

      <div className="space-y-5 md:col-span-2 xl:col-span-1 xl:flex xl:min-h-0 xl:flex-col xl:gap-4 xl:space-y-0">
        {can?.('body_map') !== false && (
          <ECard className="flex flex-col overflow-hidden !p-0 xl:min-h-[220px] xl:flex-1" data-testid="ember-body3d">
            <div className="flex flex-none items-center justify-between px-5 pb-2 pt-4"><TwoTone a="Body map" b="in 3D" className="!text-[22px]" /><span className="rounded-full bg-[#111] px-2.5 py-1 text-[11px] font-bold text-white dark:bg-white dark:text-black">{(data?.body_sites || []).reduce((n, x) => n + (x.count || 0), 0)} spots</span></div>
            <div className="ember-3d h-[460px] min-h-0 px-2 pb-3 sm:h-[500px] xl:h-auto xl:flex-1">
              <InView className="h-full" placeholder={<Skeleton className="h-full min-h-[300px] rounded-3xl" />}>
                <Suspense fallback={<Skeleton className="m-2 h-[300px] rounded-3xl" />}>
                  <Body3D sites={data?.body_sites} latestSite={data?.recent_predictions?.[0]?.lesion_site} height="h-[340px] xl:h-full" startLayer="avatar" fill />
                </Suspense>
              </InView>
            </div>
          </ECard>
        )}
        <ECard className="hidden flex-none !px-5 !py-4 md:block" data-testid="ember-today">
          <div className="flex items-baseline justify-between gap-2">
            <h3 className="text-[22px] font-extrabold tracking-tight text-ink">Today</h3>
            <span className="text-[13px] font-bold text-muted">{new Date().toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'short' })}</span>
          </div>
          <ul className="mt-2 grid grid-cols-1 divide-y divide-line">
            {todayRows.map(([l, v, to]) => (
              <li key={l}><Link to={to} className="ember-today-row flex items-center justify-between py-[7px] text-[14px]"><span className="font-bold text-ink">{l}</span><span className="flex items-center gap-2 text-[15px] font-extrabold tabular-nums text-ink">{v ?? 0}<span className={`h-1.5 w-1.5 rounded-full ${v > 0 ? 'bg-ember' : 'bg-transparent'}`} /></span></Link></li>
            ))}
          </ul>
        </ECard>
      </div>
      {open && <PredictionDrawer item={open} onClose={() => setOpen(null)} />}
    </div>
  )
}

/** Patient home on phones in the Ember look. */
export function EmberPatientHome() {
  const { user, can } = useAuth()
  useEffect(() => { syncNextCheck() }, [])
  const { data, loading, reload } = useAsync(() => historyApi.list({ page: 1, page_size: 50 }), [], user?.id ? `phome_${user.id}` : '')
  useLiveEvent(['prediction.', 'lesion.'], () => reload())
  const { total: unread } = useUnread()
  const alerts = useAlertSwitch()
  const [open, setOpen] = useState(null)
  const items = data?.items || []
  const last = items[0]
  const days = last ? Math.floor((Date.now() - parseTime(last.created_at)) / 864e5) : null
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
    <div className="animate-fadein space-y-5 md:grid md:grid-cols-2 md:items-start md:gap-5 md:space-y-0 xl:grid-cols-[1.05fr_1fr_.9fr]" data-testid="ember-home">
      <div className="space-y-5">
      <Greeting user={user} />
      <HomeQuick />
      <UVCard />

      <ECard dark className="relative overflow-hidden !p-5" data-testid="ember-balance">
        <div className="pointer-events-none absolute -right-16 -top-20 h-56 w-56 rounded-full bg-ember/20 blur-3xl" />
        <div className="relative flex items-center justify-between">
          <Caption dark>Skin checks</Caption>
          {last && <span className="flex items-center gap-1.5 rounded-full bg-white/10 px-2.5 py-1 text-[11px] font-bold ring-1 ring-white/15"><span className={`h-1.5 w-1.5 rounded-full ${RISK_DOT[risk] || 'bg-slate-400'}`} />{risk === 'high' ? 'See a doctor' : risk === 'medium' ? 'Have it checked' : 'Looks harmless'}</span>}
        </div>
        <p className="relative mt-2 text-[44px] font-extrabold leading-none tracking-tight"><BigNum value={items.length} /></p>
        <div className="relative mt-3"><TrendChip dark value={1} label={last ? `Last: ${CLASS_META[last.predicted_class]?.name}` : 'Take your first check'} /></div>
        <div className="relative mt-6 flex items-center justify-between">
          <span className="text-[12px] tracking-[.2em] text-white/50">···· {last ? timeAgo(last.created_at) : 'no checks yet'}</span>
          <AlertToggle alerts={alerts} />
        </div>
      </ECard>

      <div className="grid grid-cols-4 gap-2.5" data-testid="ember-actions">
        <QuickAction to="/predict" icon={Camera} label="Check" primary />
        <QuickAction to="/history" icon={ClipboardList} label="History" />
        <QuickAction to="/appointments" icon={CalendarCheck} label="Check-ups" />
        <QuickAction to="/messages" icon={MessageSquare} label="Doctor" badge={unread} />
      </div>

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

      </div>
      <div className="space-y-5">
      <Activity items={items.slice(0, 4)} loading={loading} onOpen={setOpen} />
      {last && <AnalysisActions id={last.id} ownerId={last.owner_id} ownerName={user?.full_name} summary={CLASS_META[last.predicted_class]?.name} />}

      <WeekCard activity={activity} title="Checks" unit="checks" />

      </div>
      <div className="space-y-5 md:col-span-2 xl:col-span-1">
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
      {open && <PredictionDrawer item={open} onClose={() => setOpen(null)} />}
    </div>
  )
}

