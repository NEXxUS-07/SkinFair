import { rememberPref } from '../utils/desktop'
import CountUp from '../components/CountUp'
import { useLiveEvent } from '../utils/live'
import { lazy, Suspense, useEffect, useState } from 'react'
import { holdFixedSize } from '../utils/display'
import { isNative } from '../utils/native'
import { roleLabel } from '../utils/roles'
import { Link } from 'react-router-dom'
import { Activity, ArrowRight, CalendarCheck, LayoutDashboard, Camera, ClipboardCheck, MessageSquare, Sparkles as Spark, GitCompareArrows, Layers, PieChart as PieIcon, ScanSearch, ShieldAlert, ShieldCheck, X } from 'lucide-react'
import { Area, AreaChart, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import Avatar from '../components/Avatar'
import WeatherCard from '../components/WeatherCard'
import { RISK_FILL } from '../components/BodyMap'
const Body3D = lazy(() => import('../components/Body3D'))
import InView from '../components/InView'
const PatientHome = lazy(() => import('./PatientHome'))
import PredictionDrawer from '../components/PredictionDrawer'
import { Badge, Button, Card, CardHeader, ClassBadge, EmptyState, ErrorAlert, Progress, RiskBadge, Skeleton } from '../components/ui'
import { useAuth } from '../context/AuthContext'
import { useTheme } from '../context/ThemeContext'
import { EmberPatientHome, EmberStaffHome } from '../components/EmberHome'
import useAsync from '../hooks/useAsync'
import useChartTheme from '../hooks/useChartTheme'
import { useDashboard } from '../hooks/useMetrics'
import { mediaUrl, metricsApi } from '../utils/api'
import { CLASS_META, fmtDay, num, pct, timeAgo } from '../utils/classes'
import { parseTime } from '../utils/clock'

export const firstName = (n) => (n || '').split(' ').filter((p) => !/^(dr|prof|mr|ms|mrs)\.?$/i.test(p))[0] || 'there'
export const grade = (s) => (s == null ? '—' : s >= 0.85 ? 'A' : s >= 0.75 ? 'B' : s >= 0.65 ? 'C' : 'D')
const Scale = ShieldCheck

/* ---------- tiny inline charts for the metric tiles (reference: vitals cards) ---------- */
function Bars({ values }) {
  const max = Math.max(...values, 1)
  return (
    <svg viewBox={`0 0 ${values.length * 12} 60`} className="h-20 w-full" preserveAspectRatio="none" aria-hidden="true">
      {values.map((v, i) => {
        const h = 6 + (v / max) * 50
        return (
          <g key={i}>
            <rect x={i * 12 + 4} y={2} width="3" height="56" rx="1.5" className="fill-subtle" />
            <rect x={i * 12 + 4} y={58 - h} width="3" height={h} rx="1.5" className="fill-line" />
            <rect x={i * 12 + 4} y={58 - h} width="3" height={Math.min(10, h)} rx="1.5" fill="#EF4444" />
          </g>
        )
      })}
    </svg>
  )
}
function Line({ values, color = '#EF4444' }) {
  const max = Math.max(...values, 1)
  const pts = values.map((v, i) => `${(i / Math.max(values.length - 1, 1)) * 120},${52 - (v / max) * 44}`).join(' ')
  return (
    <svg viewBox="0 0 120 60" className="h-20 w-full" preserveAspectRatio="none" aria-hidden="true">
      <line x1="0" y1="40" x2="120" y2="40" stroke={color} strokeOpacity=".25" strokeDasharray="2 3" />
      <polyline fill="none" stroke={color} strokeWidth="1.4" strokeLinejoin="round" points={pts} />
    </svg>
  )
}
function Wave({ value = 0.5 }) {
  const amp = 10 + value * 14
  const path = (phase) => Array.from({ length: 61 }, (_, i) => `${i * 2},${32 + Math.sin(i / 7 + phase) * amp * Math.sin((i / 60) * Math.PI)}`).join(' ')
  return (
    <svg viewBox="0 0 120 64" className="h-20 w-full" preserveAspectRatio="none" aria-hidden="true">
      <polyline fill="none" stroke="#EF4444" strokeOpacity=".55" strokeWidth="1.3" points={path(0)} />
      <polyline fill="none" className="stroke-ink" strokeOpacity=".7" strokeWidth="1.3" points={path(2.2)} />
    </svg>
  )
}
function AreaMini({ values }) {
  const max = Math.max(...values, 1)
  const pts = values.map((v, i) => `${(i / Math.max(values.length - 1, 1)) * 120},${54 - (v / max) * 40}`)
  return (
    <svg viewBox="0 0 120 60" className="h-20 w-full" preserveAspectRatio="none" aria-hidden="true">
      <defs><linearGradient id="am" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" style={{ stopColor: 'rgb(var(--brand-500))' }} stopOpacity=".35" /><stop offset="100%" style={{ stopColor: 'rgb(var(--brand-500))' }} stopOpacity="0" /></linearGradient></defs>
      <polygon fill="url(#am)" points={`0,60 ${pts.join(' ')} 120,60`} />
      <polyline fill="none" style={{ stroke: 'rgb(var(--brand-500))' }} strokeWidth="1.5" points={pts.join(' ')} />
    </svg>
  )
}

function Tile({ label, value, unit, icon, children, loading }) {
  return (
    <Card className="flex min-h-[150px] flex-col p-4">
      <div className="flex items-start justify-between gap-2">
        <p className="text-sm text-muted">{label}</p>
        <span aria-hidden="true">{icon}</span>
      </div>
      {loading ? <Skeleton className="mt-2 h-8 w-24" /> : <p className="mt-1 text-[30px] font-medium leading-none tracking-tight text-ink tabular-nums"><CountUp value={value} />{unit && <span className="ml-1 text-base text-muted">{unit}</span>}</p>}
      <div className="mt-auto pt-3">{children}</div>
    </Card>
  )
}
const Blob = ({ color }) => (
  <span className="block h-14 w-14 rounded-[40%] shadow-inner" aria-hidden="true"
    style={{ background: `radial-gradient(circle at 35% 30%, #fff8 0 8%, transparent 9%), radial-gradient(circle at 50% 55%, ${color} 0 45%, ${color}55 65%, transparent 72%)` }} />
)
function Marker({ label, value, at, gradient }) {
  return (
    <div>
      <div className="relative mb-2 flex items-end justify-between">
        <p className="text-[15px] text-ink">{label}</p>
        <div className="absolute -top-1 flex -translate-x-1/2 flex-col items-center" style={{ left: `${Math.min(97, Math.max(3, at * 100))}%` }}>
          <span className="whitespace-nowrap text-xs text-ink2">{value} <span className="inline-block h-2 w-2 rounded-full align-middle" style={{ background: gradient ? 'rgb(var(--brand-500))' : 'rgb(var(--ink))' }} /></span>
          <span className="h-5 border-l border-dashed border-ink" />
        </div>
      </div>
      <div className="h-6 overflow-hidden rounded-full bg-subtle" role="progressbar" aria-label={label} aria-valuenow={Math.round(at * 100)} aria-valuemin={0} aria-valuemax={100}>
        <div className="h-full rounded-full transition-all duration-700" style={{ width: `${at * 100}%`, background: gradient ? 'linear-gradient(90deg,rgb(var(--brand-200)),rgb(var(--brand-500)))' : 'linear-gradient(90deg,#E5E7E6,#C9CFCC)' }} />
      </div>
    </div>
  )
}

function ActivityChart({ data, ct, fill = false }) {
  return (
    <InView className={`${fill ? 'h-full min-h-[160px]' : 'h-52'} px-2 pb-2 pt-3`}>
      <ResponsiveContainer>
        <AreaChart data={data} margin={{ top: 4, right: 16, left: -18, bottom: 0 }}>
          <defs>
            <linearGradient id="gTotal" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={ct.after} stopOpacity={0.35} /><stop offset="100%" stopColor={ct.after} stopOpacity={0} /></linearGradient>
            <linearGradient id="gHigh" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#DC2626" stopOpacity={0.3} /><stop offset="100%" stopColor="#DC2626" stopOpacity={0} /></linearGradient>
          </defs>
          <XAxis dataKey="date" tickFormatter={fmtDay} tick={{ fontSize: 11, fill: ct.axis }} axisLine={false} tickLine={false} interval="preserveStartEnd" minTickGap={24} />
          <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: ct.axis }} axisLine={false} tickLine={false} />
          <Tooltip contentStyle={ct.tooltip} labelFormatter={fmtDay} cursor={{ stroke: ct.grid }} />
          <Area type="monotone" dataKey="total" name="Analyses" stroke={ct.after} strokeWidth={2} fill="url(#gTotal)" />
          <Area type="monotone" dataKey="high" name="High-risk" stroke="#DC2626" strokeWidth={2} fill="url(#gHigh)" />
        </AreaChart>
      </ResponsiveContainer>
    </InView>
  )
}

function RiskPanel({ risk, total, avgConf, avgMs }) {
  const rows = [['high', 'High risk', '#DC2626', 'Melanoma, basal cell carcinoma'], ['medium', 'Medium risk', '#D97706', 'Actinic keratoses'], ['low', 'Low risk', '#16A34A', 'Nevi, keratoses, DF, vascular']]
  return (
    <div className="space-y-2.5 p-4">
      {rows.map(([k, l, c, d]) => (
        <div key={k}>
          <div className="mb-1.5 flex items-center justify-between text-sm">
            <span className="flex items-center gap-2 font-medium text-ink"><span className="h-2 w-2 rounded-full" style={{ background: c }} />{l}</span>
            <span className="tabular-nums text-ink2">{risk[k]} <span className="text-muted">· {total ? Math.round((risk[k] / total) * 100) : 0}%</span></span>
          </div>
          <Progress value={total ? risk[k] / total : 0} color={c} className="h-2" />
          <p className="mt-1 text-[11px] text-muted">{d}</p>
        </div>
      ))}
      <div className="grid grid-cols-2 gap-3 border-t border-line pt-2">
        <div><p className="text-xs text-muted">Avg confidence</p><p className="text-lg font-semibold text-ink tabular-nums">{pct(avgConf)}</p></div>
        <div><p className="text-xs text-muted">Avg processing</p><p className="text-lg font-semibold text-ink tabular-nums">{avgMs ? `${(avgMs / 1000).toFixed(1)} s` : '—'}</p></div>
      </div>
    </div>
  )
}

function Donut({ data, ct, stack = false }) {
  const inner = data.map((d) => ({ name: d.class, value: d.real + d.synthetic }))
  const outer = data.flatMap((d) => [
    { name: `${d.class} · real`, value: d.real, color: CLASS_META[d.class].color, op: 1 },
    { name: `${d.class} · synthetic`, value: d.synthetic, color: CLASS_META[d.class].color, op: 0.35 },
  ])
  const total = inner.reduce((a, b) => a + b.value, 0)
  const syn = data.reduce((a, b) => a + b.synthetic, 0)
  if (!total) return <EmptyState icon={PieIcon} title="No training data summary" text="Run the ML pipeline to populate the class distribution." />
  return (
    <div className={`grid items-center gap-4 ${stack ? '' : 'md:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]'}`}>
      <InView className={`relative ${stack ? 'h-48' : 'h-60'}`}>
        <ResponsiveContainer>
          <PieChart>
            <Pie data={inner} dataKey="value" innerRadius="44%" outerRadius="63%" paddingAngle={1.5} stroke="none">
              {inner.map((d) => <Cell key={d.name} fill={CLASS_META[d.name].color} />)}
            </Pie>
            <Pie data={outer} dataKey="value" innerRadius="67%" outerRadius="80%" paddingAngle={0.5} stroke={ct.dark ? '#0F1523' : '#fff'} strokeWidth={1}>
              {outer.map((d) => <Cell key={d.name} fill={d.color} fillOpacity={d.op} />)}
            </Pie>
            <Tooltip contentStyle={ct.tooltip} formatter={(v, n) => [v.toLocaleString(), n]} />
          </PieChart>
        </ResponsiveContainer>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
          <p className="text-2xl font-bold text-ink tabular-nums">{total.toLocaleString()}</p>
          <p className="text-[11px] text-muted">train images</p>
          <p className="mt-0.5 text-[11px] font-semibold text-accent">{syn.toLocaleString()} synthetic</p>
        </div>
      </InView>
      <table className="w-full text-sm">
        <thead><tr className="text-left text-[11px] uppercase tracking-wide text-muted"><th className="pb-2 font-medium">Class</th><th className="pb-2 text-right font-medium">Real</th><th className="pb-2 text-right font-medium">Synth.</th><th className="pb-2 pl-4 font-medium">Mix</th></tr></thead>
        <tbody className="divide-y divide-line">
          {data.map((d) => {
            const t = d.real + d.synthetic || 1
            return (
              <tr key={d.class}>
                <td className="py-1.5"><span className="flex items-center gap-2 font-medium text-ink"><span className="h-2 w-2 rounded-full" style={{ background: CLASS_META[d.class].color }} />{d.class}</span></td>
                <td className="py-1.5 text-right tabular-nums text-ink2">{d.real.toLocaleString()}</td>
                <td className="py-1.5 text-right tabular-nums text-ink2">{d.synthetic.toLocaleString()}</td>
                <td className="py-1.5 pl-4"><div className="flex h-1.5 w-20 overflow-hidden rounded-full bg-subtle"><div style={{ width: `${(d.real / t) * 100}%`, background: CLASS_META[d.class].color }} /><div style={{ width: `${(d.synthetic / t) * 100}%`, background: CLASS_META[d.class].color, opacity: 0.35 }} /></div></td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

function FairnessBars({ fp }) {
  const rows = [
    ['Demographic parity diff. (sex)', fp.dpd_before, fp.dpd_after],
    ['Equal opportunity diff. (sex)', fp.eod_before, fp.eod_after],
    ['Recall gap across classes', fp.recall_gap_before, fp.recall_gap_after],
    ['Training-set class parity gap', fp.dataset_dpd_before, fp.dataset_dpd_after],
  ].filter((r) => r[1] != null && r[2] != null)
  if (!rows.length) return <EmptyState icon={Scale} title="No fairness results yet" text="Metrics appear after the baseline and balanced models are evaluated." />
  const max = Math.max(...rows.flatMap((r) => [r[1], r[2]]), 0.01)
  return (
    <div className="space-y-5 p-5">
      {rows.map(([label, b, a]) => {
        const imp = b ? ((b - a) / b) * 100 : 0
        return (
          <div key={label}>
            <div className="mb-2 flex items-center justify-between gap-2 text-sm">
              <span className="font-medium text-ink">{label}</span>
              <Badge tone={imp >= 0 ? 'green' : 'red'}>{imp >= 0 ? '↓' : '↑'} {Math.abs(imp).toFixed(0)}%</Badge>
            </div>
            {[['Before', b, '#94A3B8'], ['After', a, '#157F46']].map(([l, v, c]) => (
              <div key={l} className="mb-1 flex items-center gap-3">
                <span className="w-11 text-[11px] text-muted">{l}</span>
                <Progress value={v / max} color={c} className="h-2 flex-1" />
                <span className="w-12 text-right text-xs tabular-nums text-ink2">{num(v)}</span>
              </div>
            ))}
          </div>
        )
      })}
      <p className="text-[11px] text-muted">Lower is fairer · before = baseline model, after = fairness-balanced model.</p>
    </div>
  )
}

/** Today's work at a glance (staff): Google-style tonal tiles, one tap from each. */
function TodayTiles() {
  const { data: t, reload } = useAsync(() => metricsApi.today().catch(() => null), [])
  useLiveEvent(['prediction.', 'appointment.', 'case.message'], () => setTimeout(reload, 800))
  const v = t || {}
  const tiles = [
    ['/history', Spark, 'New analyses today', v.analyses_today ?? '–', null, 'blue', v.analyses_today ? 'View analyses' : 'Start one'],
    ['/reviews', ClipboardCheck, 'Reviews waiting', v.reviews_waiting ?? '–', v.high_risk_waiting ? `${v.high_risk_waiting} high risk` : null, 'amber', v.reviews_waiting ? 'Review now' : 'All caught up'],
    ['/appointments?tab=upcoming', CalendarCheck, 'Check-ups today', v.checkups_today ?? '–', v.checkup_requests ? `${v.checkup_requests} new request${v.checkup_requests === 1 ? '' : 's'}` : null, 'green', v.checkups_today ? 'See schedule' : 'Nothing booked'],
    ['/messages', MessageSquare, 'Unread messages', v.unread_messages ?? '–', null, 'rose', v.unread_messages ? 'Open inbox' : 'No new messages'],
  ]
  const TONE = {
    blue: 'bg-[#e8f0fe] text-[#174ea6] dark:bg-[#1a2a44] dark:text-[#a8c7fa]',
    amber: 'bg-[#fef7e0] text-[#8a5a00] dark:bg-[#3a2f12] dark:text-[#fdd663]',
    green: 'bg-[#e6f4ea] text-[#0d652d] dark:bg-[#15321f] dark:text-[#81c995]',
    rose: 'bg-[#fce8e6] text-[#a50e0e] dark:bg-[#3c1d1b] dark:text-[#f6aea9]',
  }
  const DOT = { blue: 'bg-[#1a73e8] dark:bg-[#8ab4f8]', amber: 'bg-[#f9ab00] dark:bg-[#fdd663]', green: 'bg-[#1e8e3e] dark:bg-[#81c995]', rose: 'bg-[#d93025] dark:bg-[#f28b82]' }
  return (
    <div className="grid grid-cols-2 gap-3">
      {tiles.map(([to, Icon, label, n, sub, tone, cta]) => (
        <Link key={label} to={to} data-tone={tone}
          className={`today-tile group flex min-h-[112px] flex-col justify-between rounded-[24px] p-4 transition duration-200 hover:-translate-y-0.5 hover:shadow-pop active:scale-[.985] ${TONE[tone]}`}>
          <div className="flex items-start justify-between gap-2">
            <span className={`flex h-9 w-9 items-center justify-center rounded-full text-white dark:text-[#0b0f14] ${DOT[tone]}`}><Icon className="h-[18px] w-[18px]" /></span>
            <p className="text-3xl font-bold leading-none tabular-nums">{n}</p>
          </div>
          <div className="mt-2">
            <p className="text-sm font-semibold opacity-90">{label}</p>
            <p className="text-xs font-medium opacity-70">{sub || cta}</p>
          </div>
        </Link>
      ))}
    </div>
  )
}

/** True on phone-width screens (follows rotation and window size). */
function usePhone() {
  const q = '(max-width: 767px)'
  const [on, setOn] = useState(() => window.matchMedia?.(q).matches ?? false)
  useEffect(() => {
    const m = window.matchMedia?.(q)
    if (!m) return undefined
    const f = () => setOn(m.matches)
    m.addEventListener('change', f)
    return () => m.removeEventListener('change', f)
  }, [])
  return on
}

export default function Dashboard({ full = false }) {
  const { user } = useAuth()
  const { uiStyle } = useTheme()
  const phone = usePhone()
  // the new look (Ember): the finance-style home (black card, quick actions, dial, dot charts), 3 columns on a computer
  const ember = uiStyle === 'ember'
  useEffect(() => { if (!isNative || !ember || !phone) return undefined; holdFixedSize(true); return () => holdFixedSize(false) }, [ember, phone])
  if (user?.role === 'patient') return ember ? <EmberPatientHome /> : <PatientHome />
  if (ember && !full) return <EmberStaffHome />
  return <StaffDashboard />
}

/** How the AI was trained, step by step (honest: the 2M images are PanDerm's pre-training by its authors). */
function TrainingPipeline({ modelName, vertical = false }) {
  const STEPS = [
    ['2M+', 'dermatology images', 'Pre-training of PanDerm by its authors (Yan et al., Nature Medicine 2025): it learned what skin looks like.', 'from-violet-500 to-indigo-600'],
    ['8,661', 'training images', 'SkinFair training on HAM10000: 7,009 real dermatoscope photos + 1,652 synthetic images for rare types.', 'from-sky-500 to-cyan-600'],
    ['1,503', 'tuning photos', 'Real photos used to choose how much each model counts and to calibrate confidence.', 'from-teal-500 to-emerald-600'],
    ['1,503', 'test photos', 'Real photos never seen in training or tuning: 77.4% balanced accuracy (all 7 types equal), 73.5% of melanomas found.', 'from-emerald-500 to-green-700'],
  ]
  return (
    <Card>
      <CardHeader icon={Layers} title="How the AI was trained" subtitle={modelName} />
      <ol className={`grid gap-3 p-4 ${vertical ? '' : 'md:grid-cols-2 xl:grid-cols-4'}`}>
        {STEPS.map(([n, unit, text, grad], i) => (
          <li key={unit} className={`relative rounded-3xl bg-subtle ${vertical ? 'p-3' : 'p-4'}`}>
            <div className="flex items-center gap-3">
              <span className={`inline-flex h-8 w-8 flex-none items-center justify-center rounded-full bg-gradient-to-br text-sm font-bold text-white ${grad}`}>{i + 1}</span>
              <p className="text-2xl font-extrabold tabular-nums text-ink">{n} <span className="text-sm font-semibold text-ink2">{unit}</span></p>
            </div>
            <p className={`text-[12.5px] leading-snug text-muted ${vertical ? 'mt-1.5' : 'mt-2'}`}>{text}</p>
          </li>
        ))}
      </ol>
    </Card>
  )
}

/** Phones: a greeting card with the day's key numbers and the main action. */
function PhoneHero({ name, data }) {
  const hour = new Date().getHours()
  const stats = [[data ? pct(data.model_accuracy, 1) : '—', 'Accuracy'], ...(data?.accuracy_when_sure != null ? [[pct(data.accuracy_when_sure, 1), 'When sure']] : []), [data?.patients ?? '—', 'Patients'], [grade(data?.fairness_score), 'Fairness']]
  return (
    <div className="ember-hero relative overflow-hidden rounded-[28px] bg-gradient-to-br from-brand-500 via-brand-700 to-emerald-950 p-5 text-white shadow-glow md:hidden" data-testid="phone-hero">
      <div className="pointer-events-none absolute -right-10 -top-12 h-44 w-44 rounded-full bg-white/10" />
      <div className="pointer-events-none absolute -bottom-16 right-10 h-36 w-36 rounded-full bg-emerald-300/10" />
      <p className="relative text-[13px] font-semibold text-white/80">{hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening'}</p>
      <p className="relative text-[26px] font-extrabold leading-tight tracking-tight">{name || 'Welcome'}</p>
      <div className="relative mt-4 grid grid-cols-4 gap-2">
        {stats.map(([v, l]) => (
          <div key={l} className="rounded-2xl bg-white/10 px-3 py-2 ring-1 ring-white/15">
            <p className="text-lg font-extrabold leading-none tabular-nums">{v}</p>
            <p className="mt-1 text-[11px] font-semibold text-white/75">{l}</p>
          </div>
        ))}
      </div>
      <Link to="/predict" className="relative mt-4 flex h-12 items-center justify-center gap-2 rounded-2xl bg-white text-[15px] font-bold text-brand-700 shadow-[0_8px_20px_-8px_rgba(0,0,0,.4)] active:scale-[.98]">
        <Camera className="h-5 w-5" /> New analysis
      </Link>
    </div>
  )
}

function StaffDashboard() {
  // the Android app: the dashboard keeps its size (no pinch zoom)
  useEffect(() => { if (!isNative) return undefined; holdFixedSize(true); return () => holdFixedSize(false) }, [])
  const { user, can } = useAuth()
  const ct = useChartTheme()
  const { data, loading, error, reload } = useDashboard()
  useLiveEvent(['prediction.', 'records.'], () => reload())
  const health = useAsync(() => metricsApi.health(), [])
  const [sel, setSel] = useState(null)
  const [site, setSite] = useState(null)
  const total = data ? data.risk_breakdown.high + data.risk_breakdown.medium + data.risk_breakdown.low : 0
  const act = data?.activity || []
  const top = [...(data?.class_distribution || [])].filter((c) => c.predicted).sort((a, b) => b.predicted - a.predicted).slice(0, 3)
  const ok = health.data?.classifier

  const pd = health.data?.ensemble?.panderm
  // 9.11: the model that actually answers (9.10 ConvNeXt + DINOv2); the old pair only draws the heat map now
  const modelName = (health.data?.ensemble?.combined?.members || ['ConvNeXt-Tiny', 'DINOv2']).join(' + ') + (health.data?.panderm ? ` + PanDerm ${pd?.variant === 'large' ? 'Large' : 'Base'}` : '')
  const [tab, setTabState] = useState(() => { try { return localStorage.getItem('skinfair.dashTab') === 'ai' ? 'ai' : 'overview' } catch { return 'overview' } })
  const setTab = (t) => { setTabState(t); try { localStorage.setItem('skinfair.dashTab', t) } catch { /* ignore */ } rememberPref('skinfair.dashTab', t) }
  const TABS = [['overview', 'Overview', LayoutDashboard], ['ai', 'AI & data', ShieldCheck]]
  const recent = data?.recent_predictions || []

  return (
    <div className="animate-fadein space-y-4">
      {error && <ErrorAlert message={error} onRetry={reload} />}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-full bg-surface p-1 shadow-card ring-1 ring-line" role="tablist" aria-label="Dashboard">
          {TABS.map(([k, l, I]) => (
            <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
              className={`inline-flex items-center gap-2 rounded-full px-4 py-2 text-sm font-semibold transition ${tab === k ? 'bg-brand-600 text-white shadow-glow' : 'text-ink2 hover:text-ink'}`}>
              <I className="h-4 w-4" />{l}
            </button>
          ))}
        </div>
        <p className="hidden text-sm text-muted md:block">Hello, {firstName(user?.full_name)} · {modelName}</p>
      </div>
      {tab === 'overview' && <PhoneHero name={firstName(user?.full_name)} data={data} />}

      {tab === 'overview' && (
        <div className="grid gap-4 lg:grid-cols-2 xl:h-[calc(100dvh-280px)] xl:min-h-[560px] xl:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)_minmax(0,1.1fr)]">
          {/* 3D body: fills the column, follows the window size */}
          <section aria-labelledby="insights-title" className="relative order-2 flex min-h-[400px] min-w-0 flex-col gap-3 md:min-h-[560px] lg:order-none xl:min-h-0">
            <div className="flex flex-wrap items-end justify-between gap-x-3 gap-y-1">
              <h1 id="insights-title" className="whitespace-nowrap text-xl font-extrabold tracking-tight text-ink md:text-2xl">Skin insights</h1>
              <dl className="hidden gap-3 text-right md:flex">
                <div><dd className="text-lg font-bold leading-none text-ink">{grade(data?.fairness_score)}</dd><dt className="text-[11px] text-muted">Fairness</dt></div>
                <div><dd className="text-lg font-bold leading-none tabular-nums text-ink">{data ? pct(data.model_accuracy, 1) : '—'}</dd><dt className="text-[11px] text-muted">Accuracy</dt></div>
                {data?.accuracy_when_sure != null && <div title="Accuracy on the photos the AI is sure about; the others get 'Not sure: see a doctor'"><dd className="text-lg font-bold leading-none tabular-nums text-ink">{pct(data.accuracy_when_sure, 1)}</dd><dt className="text-[11px] text-muted">When sure</dt></div>}
                <div><dd className="text-lg font-bold leading-none tabular-nums text-ink">{data?.patients ?? '—'}</dd><dt className="text-[11px] text-muted">Patients</dt></div>
              </dl>
            </div>
            <div className="relative min-h-0 flex-1">
              {loading ? <Skeleton className="h-full min-h-[320px] w-full rounded-[28px] md:min-h-[460px]" /> : (
                <Suspense fallback={<Skeleton className="h-full min-h-[320px] w-full rounded-[28px] md:min-h-[460px]" />}>
                  {can('body_map') && <Body3D sites={data?.body_sites} selected={site?.sources?.[0]} onSelect={setSite} latestSite={recent[0]?.lesion_site} fill />}
                </Suspense>
              )}
            {site && (
              <div className="absolute left-1/2 top-12 z-10 w-64 -translate-x-1/2 animate-pop rounded-3xl bg-surface p-4 shadow-pop ring-1 ring-line " role="status">
                <button onClick={() => setSite(null)} aria-label="Close site details" className="absolute right-3 top-3 rounded-full p-1 text-muted hover:bg-subtle"><X className="h-4 w-4" /></button>
                <p className="text-xs uppercase tracking-wider text-muted">Body site</p>
                <p className="text-lg font-medium capitalize text-ink">{site.sources.join(', ')}</p>
                <p className="mt-1 text-sm text-ink2">{site.count} analys{site.count === 1 ? 'is' : 'es'} · highest risk <span className="font-semibold capitalize" style={{ color: site.max_risk === 'medium' ? '#9A9314' : RISK_FILL[site.max_risk] }}>{site.max_risk}</span></p>
                <Link to="/timeline" className="mt-3 inline-flex items-center gap-1 text-sm font-semibold text-accent hover:underline">Open lesion tracking <ArrowRight className="h-4 w-4" /></Link>
                <Link to="/moles" className="ml-3 mt-3 inline-flex items-center gap-1 text-sm font-semibold text-accent hover:underline">Mole map</Link>
                <Link to="/diary" className="ml-3 mt-3 inline-flex items-center gap-1 text-sm font-semibold text-accent hover:underline">Skin diary</Link>
              </div>
            )}
            </div>
          </section>

          {/* today + activity (first on phones, above the 3D body) */}
          <div className="order-1 flex min-h-0 min-w-0 flex-col gap-4 lg:order-none">
            <TodayTiles />
            <Card className="flex min-h-[220px] flex-1 flex-col">
              <CardHeader icon={Activity} title="Analysis activity" subtitle="Last 14 days · all analyses vs high-risk findings"
                action={<div className="flex gap-3 text-xs text-muted"><span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full" style={{ background: ct.after }} />Analyses</span><span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-red-600" />High-risk</span></div>} />
              <div className="min-h-0 flex-1">{loading ? <Skeleton className="m-5 h-40" /> : data && <ActivityChart data={data.activity} ct={ct} fill />}</div>
            </Card>
          </div>

          {/* weather + latest analyses */}
          <div className="order-3 flex min-h-0 min-w-0 flex-col gap-4 lg:order-none lg:col-span-2 xl:col-span-1">
            {/* phones: the weather is a small icon next to the clock (tap it for this card) */}
            <div className="hidden md:block"><WeatherCard /></div>
            <Card className="flex min-h-[140px] flex-1 flex-col overflow-hidden">
              <CardHeader icon={Layers} title="Latest analyses" subtitle="Tap one to open it"
                action={<Link to="/history" className="inline-flex items-center gap-1 text-xs font-semibold text-accent hover:underline">All <ArrowRight className="h-3.5 w-3.5" /></Link>} />
              {loading ? <div className="space-y-2 p-4">{[1, 2].map((i) => <Skeleton key={i} className="h-12" />)}</div>
                : !recent.length ? (
                  <div className="flex flex-1 flex-col items-center justify-center gap-3 p-5 text-center">
                    <span className="flex h-11 w-11 items-center justify-center rounded-full bg-accent-soft text-accent"><ScanSearch className="h-5 w-5" /></span>
                    <p className="text-sm text-muted">No analyses yet.</p>
                    <Link to="/predict"><Button>Start analysis</Button></Link>
                  </div>
                ) : (
                  <ul className="min-h-0 flex-1 divide-y divide-line overflow-hidden">
                    {recent.slice(0, 6).map((p) => (
                      <li key={p.id}>
                        <button type="button" onClick={() => setSel(p)} className="flex w-full items-center gap-3 px-4 py-2.5 text-left transition hover:bg-subtle">
                          <img src={mediaUrl(p.image_url)} alt="" loading="lazy" className="h-10 w-10 flex-none rounded-xl object-cover" />
                          <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold text-ink">{p.class_name}</span><span className="text-xs text-muted">{pct(p.confidence)} · {timeAgo(p.created_at)}</span></span>
                          <RiskBadge risk={CLASS_META[p.predicted_class].risk} short />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
            </Card>
          </div>
        </div>
      )}

      {tab === 'ai' && (
        <div className="space-y-5">
          <div className="grid gap-5 xl:grid-cols-[330px_minmax(0,1fr)_360px]">
          <TrainingPipeline modelName={modelName} vertical />
        <Card>
          <CardHeader icon={PieIcon} title="Training data: real vs synthetic" subtitle="Inner ring: total per class · outer ring: real (solid) vs diffusion-generated (light)" />
          <div className="p-5">{loading ? <Skeleton className="h-60" /> : data && <Donut data={data.class_distribution} ct={ct} stack />}</div>
        </Card>
        <Card>
          <CardHeader icon={ShieldCheck} title="Fairness progress" subtitle="Before vs after diffusion-based balancing"
            action={<Link to="/metrics" className="text-xs font-semibold text-accent hover:underline">Details</Link>} />
          {loading ? <div className="space-y-4 p-5">{[1, 2, 3].map((i) => <Skeleton key={i} className="h-12" />)}</div> : data && <FairnessBars fp={data.fairness_progress} />}
        </Card>
      </div>
          <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-4">
          <Card className="p-4 md:col-span-2">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <p className="text-sm text-muted">Deployed model · {health.data?.device?.toUpperCase() || 'CPU'}</p>
                <p className="mt-1 text-base font-semibold leading-snug text-ink">{modelName}</p>
              </div>
              <span className="inline-flex flex-none items-center gap-2 rounded-full bg-surface px-3 py-1.5 text-sm text-ink shadow-card ring-1 ring-line">
                <span className={`h-2 w-2 rounded-full ${ok ? 'bg-brand-500' : health.loading ? 'bg-amber-400' : 'bg-red-500'}`} />{ok ? 'Normal' : health.loading ? 'Checking' : 'Offline'}
              </span>
            </div>
            <div className="mt-3 space-y-3">
              <Marker label="Fairness score" value={data ? num(data.fairness_score, 2) : '—'} at={data?.fairness_score || 0} />
              <Marker label="Balanced accuracy" value={data ? pct(data.balanced_accuracy, 1) : '—'} at={data?.balanced_accuracy || 0} gradient />
              {data?.accuracy_when_sure != null && <Marker label={`Accuracy when sure (${pct(data.answered_share, 0)} of photos)`} value={pct(data.accuracy_when_sure, 1)} at={data.accuracy_when_sure} gradient />}
              {data?.melanoma_recall != null && <Marker label="Melanomas found" value={pct(data.melanoma_recall, 1)} at={data.melanoma_recall} />}
            </div>
          </Card>
        <Card className="md:col-span-2">
          <CardHeader icon={ShieldAlert} title="Risk breakdown" subtitle="Share of predictions by clinical risk" />
          {loading ? <div className="space-y-4 p-5">{[1, 2, 3].map((i) => <Skeleton key={i} className="h-10" />)}</div>
            : data && <RiskPanel risk={data.risk_breakdown} total={total} avgConf={data.avg_confidence} avgMs={data.avg_processing_ms} />}
        </Card>
          </div>
          <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-4">
          <Tile label="Analyses (14 days)" loading={loading} value={act.reduce((a, d) => a + d.total, 0)} icon={<Activity className="h-6 w-6 text-red-500" />}>
            <Bars values={act.map((d) => d.total)} />
          </Tile>
          <Tile label="High-risk findings" loading={loading} value={data?.risk_breakdown.high ?? '—'} icon={<ShieldAlert className="h-6 w-6 text-red-500" />}>
            <Line values={act.map((d) => d.high)} />
          </Tile>
          <Tile label="Avg confidence" loading={loading} value={data?.avg_confidence != null ? Math.round(data.avg_confidence * 100) : '—'} unit={data?.avg_confidence != null ? '%' : ''} icon={<span className="block h-6 w-6 rounded-full bg-gradient-to-br from-red-400 to-red-600" />}>
            <Wave value={data?.avg_confidence || 0.5} />
          </Tile>
          <Tile label="Avg analysis time" loading={loading} value={data?.avg_processing_ms ? Math.round(data.avg_processing_ms) : '—'} unit={data?.avg_processing_ms ? 'ms' : ''} icon={<span className="block h-6 w-4 rounded-b-full rounded-t-md bg-gradient-to-b from-red-300 to-red-600" />}>
            <AreaMini values={act.map((d) => d.total + 1)} />
          </Tile>

          <Card className="relative overflow-hidden p-4">
            <div className="flex items-start justify-between gap-2"><p className="text-lg font-semibold text-ink">Analysis activity</p>
              <span className="flex h-8 w-8 flex-none items-center justify-center rounded-full bg-gradient-to-br from-brand-300 to-brand-700 shadow-glow" aria-hidden="true" /></div>
            <p className="mt-2 font-medium text-ink">This week vs last week</p>
            <p className="relative z-10 mt-1 max-w-[13rem] text-sm text-muted">{data ? `${data.predictions_this_week} analyses this week, ${data.predictions_last_week} last week.` : 'Loading activity…'}</p>
            <p className="mt-2 text-[32px] font-medium leading-none tracking-tight text-ink tabular-nums">{data ? `${data.trend_pct >= 0 ? '+' : ''}${Math.round(data.trend_pct)}` : '—'}<span className="ml-2 text-2xl text-muted">%</span></p>
            <div aria-hidden="true" className="absolute -bottom-10 -right-10 h-32 w-32 rounded-full opacity-80"
              style={{ background: 'radial-gradient(circle at 35% 30%, #ffffffaa 0 6%, transparent 7%), radial-gradient(circle at 45% 45%, #4ade80 0 20%, #157f46 45%, #0c4228 62%, transparent 64%)' }} />
          </Card>
          <div className="grid grid-cols-3 gap-2 md:col-span-2 xl:col-span-1 xl:grid-cols-1">
            {(top.length ? top : [null, null, null]).map((c, i) => (
              <Card key={c?.class || i} className="flex min-h-[64px] flex-col p-3 xl:flex-row xl:items-center xl:justify-between">
                <div className="flex items-start justify-between gap-2"><p className="text-[15px] leading-tight text-ink">{c ? c.name.split(' ').slice(0, 2).join(' ') : 'No data'}</p><span className="text-xs text-muted xl:hidden">0{i + 1}</span></div>
                <div className="mt-auto flex items-end justify-between gap-2 xl:mt-0">
                  <p className="text-sm text-muted"><span className="text-ink">{c?.predicted ?? 0}</span> found</p>
                  {c && <Blob color={CLASS_META[c.class].color} />}
                </div>
              </Card>
            ))}
          </div>
          </div>
          <div className="grid gap-5 md:grid-cols-2">
          <Card className="flex items-center gap-4 p-3 ">
            <Avatar name={user?.full_name} src={user?.avatar_url} size="h-16 w-16 rounded-2xl text-xl" className="!rounded-2xl" />
            <dl className="grid flex-1 grid-cols-2 gap-x-4 gap-y-1.5 text-sm">
              <div><dt className="text-xs text-muted">Name</dt><dd className="truncate text-[15px] text-ink">{user?.full_name}</dd></div>
              <div><dt className="text-xs text-muted">Role</dt><dd className="text-[15px] text-ink">{roleLabel(user?.role)}</dd></div>
              <div><dt className="text-xs text-muted">Member since</dt><dd className="text-[15px] text-ink">{user?.created_at ? parseTime(user.created_at).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '—'}</dd></div>
              <div><dt className="text-xs text-muted">Saved cases</dt><dd className="text-[15px] text-ink">{data?.saved_count ?? '—'}</dd></div>
            </dl>
          </Card>
          </div>
        </div>
      )}
      <PredictionDrawer item={sel} onClose={() => setSel(null)} />
    </div>
  )
}
