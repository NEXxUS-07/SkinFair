import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { AlarmClock, AlertTriangle, ArrowRight, CalendarClock, Columns2, GitCompareArrows, MapPin, Search, TrendingDown, TrendingUp, UserRound } from 'lucide-react'
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import BodyMap from '../components/BodyMap'
import FindCareCTA from '../components/FindCareCTA'
import { useToast } from '../context/ToastContext'
import PredictionDrawer from '../components/PredictionDrawer'
import { Badge, Button, Card, CardHeader, ClassBadge, EmptyState, ErrorAlert, PageHeader, RiskBadge, Skeleton } from '../components/ui'
import useAsync from '../hooks/useAsync'
import useChartTheme from '../hooks/useChartTheme'
import { errorMessage, historyApi, mediaUrl } from '../utils/api'
import { CLASS_META, fmtDate, fmtDay, pct, timeAgo } from '../utils/classes'
import { parseTime } from '../utils/clock'

const RISK_N = { low: 0, medium: 1, high: 2 }

/** Photo with the measured lesion outline drawn over it. */
function Outlined({ src, outline, label, tone }) {
  return (
    <div className="relative">
      <img src={src} alt={label} className="aspect-square w-full rounded-2xl object-cover ring-1 ring-line" />
      {outline?.length > 2 && (
        <svg viewBox="0 0 1 1" preserveAspectRatio="none" className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden="true">
          <polygon points={outline.map(([x, y]) => `${x},${y}`).join(' ')} fill="none" stroke={tone} strokeWidth="0.008" strokeLinejoin="round" />
        </svg>
      )}
    </div>
  )
}

const fmtSigned = (v, unit = '%') => `${v > 0 ? '+' : ''}${v}${unit}`

/** 9.9: both outlines on the earlier photo (the later photo lined up to it), and a slider between the two photos. */
function Overlay({ a, m }) {
  const [mix, setMix] = useState(50)
  const poly = (o) => o.map(([x, y]) => `${x},${y}`).join(' ')
  return (
    <div className="mt-4 grid gap-4 sm:grid-cols-2" data-testid="evolve-overlay">
      <figure>
        <div className="relative">
          <img src={mediaUrl(a.image_url)} alt="Earlier photo with both outlines" className="aspect-square w-full rounded-2xl object-cover ring-1 ring-line" />
          <svg viewBox="0 0 1 1" preserveAspectRatio="none" className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden="true">
            {m.outline_a && <polygon points={poly(m.outline_a)} fill="none" stroke="#22c55e" strokeWidth="0.008" strokeLinejoin="round" />}
            <polygon points={poly(m.outline_b_on_a)} fill="none" stroke="#ef4444" strokeWidth="0.008" strokeDasharray="0.02 0.012" strokeLinejoin="round" />
          </svg>
        </div>
        <figcaption className="mt-2 text-xs text-muted"><span className="font-bold text-emerald-700">Green</span>: earlier outline · <span className="font-bold text-red-600">red dashed</span>: latest outline, lined up on the surrounding skin</figcaption>
      </figure>
      {m.aligned_url && (
        <figure>
          <div className="relative aspect-square overflow-hidden rounded-2xl ring-1 ring-line">
            <img src={mediaUrl(a.image_url)} alt="Earlier photo" className="absolute inset-0 h-full w-full object-cover" />
            <img src={mediaUrl(m.aligned_url)} alt="Latest photo lined up" className="absolute inset-0 h-full w-full object-cover" style={{ opacity: mix / 100 }} />
          </div>
          <label className="mt-2 flex items-center gap-2 text-xs text-muted">Earlier
            <input type="range" min="0" max="100" value={mix} onChange={(e) => setMix(Number(e.target.value))} className="flex-1 accent-brand-600" aria-label="Blend between the earlier and latest photo" />
            Latest</label>
        </figure>
      )}
    </div>
  )
}

function Compare({ a, b }) {
  const [m, setM] = useState(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    if (!a || !b) return
    setM(null); setErr('')
    historyApi.compare(a.id, b.id).then(setM).catch((e) => setErr(errorMessage(e)))
  }, [a?.id, b?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!a || !b) return null
  const ra = CLASS_META[a.predicted_class].risk
  const rb = CLASS_META[b.predicted_class].risk
  const up = RISK_N[rb] > RISK_N[ra]
  const days = Math.round((parseTime(b.created_at) - parseTime(a.created_at)) / 864e5)
  const changed = m?.verdict === 'changed' || up
  return (
    <Card>
      <CardHeader icon={Columns2} title="Change between the two photos" subtitle={`${days} days apart · size, colour, border and symmetry are measured automatically (ABCDE "Evolving")`} />
      <div className="grid gap-4 p-5 sm:grid-cols-2">
        {[['Earlier', a, m?.a], ['Latest', b, m?.b]].map(([l, x, meas]) => (
          <figure key={x.id}>
            <Outlined src={mediaUrl(x.image_url)} outline={meas?.outline} label={l} tone={l === 'Latest' && changed ? '#ef4444' : '#22c55e'} />
            <figcaption className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-ink">{l} · {fmtDay(x.created_at)}</span>
              <span className="flex items-center gap-1.5"><ClassBadge cls={x.predicted_class} /> {pct(x.confidence)}</span>
            </figcaption>
          </figure>
        ))}
      </div>
      <div className="px-5 pb-5">
        {!m && !err && <Skeleton className="h-24" />}
        {err && <p className="rounded-xl bg-subtle p-3 text-sm text-ink2">Automatic measurement not possible: {err}</p>}
        {m && (
          <div className={`rounded-2xl p-4 ring-1 ${changed ? 'bg-red-50 text-red-900 ring-red-200 dark:bg-red-500/10 dark:text-red-100 dark:ring-red-500/20' : 'bg-emerald-50 text-emerald-900 ring-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-100 dark:ring-emerald-500/20'}`}>
            <p className="flex items-center gap-2 text-base font-bold">{changed ? <TrendingUp className="h-5 w-5" /> : <TrendingDown className="h-5 w-5" />}
              {changed ? 'This spot has changed: have it checked by a dermatologist' : 'No significant change measured'}</p>
            {(m.findings.length > 0 || up) && <ul className="mt-2 list-disc space-y-0.5 pl-6 text-sm">{up && <li>AI risk increased ({ra} → {rb})</li>}{m.findings.map((f) => <li key={f}>{f}</li>)}</ul>}
            <div className="mt-3 grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
              {[['Size', fmtSigned(m.change.size_pct)], ['Colour difference', `ΔE ${m.change.delta_e}`], ['Border', fmtSigned(m.change.border_pct)], ['Colours', `${m.change.colours[0]} → ${m.change.colours[1]}`]].map(([k, v]) => (
                <div key={k} className="rounded-xl bg-white/60 px-3 py-2 dark:bg-black/20"><p className="text-[11px] font-semibold uppercase tracking-wide opacity-70">{k}</p><p className="font-bold tabular-nums">{v}</p></div>
              ))}
            </div>
            {m.change.diameter_mm && <p className="mt-2 text-sm font-semibold">Widest diameter: {m.change.diameter_mm[0]} → {m.change.diameter_mm[1]} mm</p>}
            {(m.notes || []).map((n) => <p key={n} className="mt-2 text-xs font-semibold">{n}</p>)}
            <p className="mt-3 text-xs opacity-75">{m.method ? `${m.method}. ` : ''}{m.note}</p>
          </div>
        )}
        {m?.outline_b_on_a && <Overlay a={a} m={m} />}
      </div>
    </Card>
  )
}

const EVERY = [[0, 'Off'], [30, 'Every month'], [90, 'Every 3 months'], [180, 'Every 6 months'], [365, 'Every year']]

/** Re-photo reminder for one spot: you are told when its newest photo is older than the chosen interval. */
function SpotReminder({ patientRef, site, reminder, onChange }) {
  const toast = useToast()
  const set = async (every_days) => {
    try { onChange(await historyApi.setSpotReminder({ patient_ref: patientRef, site, every_days })); toast.success(every_days ? 'Reminder set' : 'Reminder off') }
    catch (e) { toast.error('Not saved', errorMessage(e)) }
  }
  return (
    <label className="flex flex-wrap items-center gap-2 text-xs font-semibold text-ink2">
      <AlarmClock className={`h-4 w-4 ${reminder?.due ? 'text-red-600' : 'text-muted'}`} />
      Re-photo reminder
      <select className="h-8 rounded-xl bg-subtle px-2 text-xs font-bold text-ink" value={reminder?.every_days || 0} onChange={(e) => set(Number(e.target.value))}>
        {EVERY.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
      {reminder?.every_days > 0 && (reminder.due
        ? <Badge tone="red">Due now: take a new photo</Badge>
        : <span className="font-medium text-muted">next by {fmtDay(reminder.due_at)}</span>)}
    </label>
  )
}

function SiteGroup({ g, onOpen, ct, patientRef, reminder, onReminder }) {
  const [pick, setPick] = useState(() => (g.items.length > 1 ? g.items.slice(-2) : []))
  const items = g.items
  const chart = items.map((x) => ({ date: x.created_at, risk: RISK_N[CLASS_META[x.predicted_class].risk], conf: x.confidence, cls: x.predicted_class }))
  const toggle = (x) => setPick((p) => (p.find((y) => y.id === x.id) ? p.filter((y) => y.id !== x.id) : [...p.slice(-1), x]))
  const [a, b] = [...pick].sort((x, y) => parseTime(x.created_at) - parseTime(y.created_at))
  return (
    <Card>
      <CardHeader icon={MapPin} title={<span className="capitalize">{g.site}</span>} subtitle={`${g.count} analyses · latest ${fmtDate(items[items.length - 1].created_at)}`}
        action={<RiskBadge risk={g.latest_risk} />} />
      <div className="space-y-4 p-5" id={`site-${g.site.replace(/\s+/g, '-')}`}>
        <SpotReminder patientRef={patientRef} site={g.site} reminder={reminder} onChange={onReminder} />
        {g.alerts.map((al) => (
          <div key={al} className="flex gap-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-900 ring-1 ring-amber-200 dark:bg-amber-500/10 dark:text-amber-200 dark:ring-amber-500/20"><AlertTriangle className="mt-0.5 h-4 w-4 flex-none" /> {al}</div>
        ))}
        {items.length > 1 && (
          <div className="h-40">
            <ResponsiveContainer>
              <LineChart data={chart} margin={{ top: 8, right: 12, left: -18, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={ct.grid} />
                <XAxis dataKey="date" tickFormatter={fmtDay} tick={{ fontSize: 11, fill: ct.axis }} />
                <YAxis yAxisId="r" domain={[0, 2]} ticks={[0, 1, 2]} tickFormatter={(v) => ['low', 'med', 'high'][v]} tick={{ fontSize: 11, fill: ct.axis }} />
                <YAxis yAxisId="c" orientation="right" domain={[0, 1]} hide />
                <Tooltip contentStyle={ct.tooltip} labelFormatter={fmtDate} formatter={(v, n, p) => (n === 'risk' ? [`${['low', 'medium', 'high'][v]} (${p.payload.cls})`, 'Risk'] : [pct(v), 'Confidence'])} />
                <Line yAxisId="r" type="stepAfter" dataKey="risk" stroke="#DC2626" strokeWidth={2} dot={{ r: 4 }} />
                <Line yAxisId="c" type="monotone" dataKey="conf" stroke={ct.after} strokeWidth={2} strokeDasharray="4 3" dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        )}
        <div className="flex gap-3 overflow-x-auto pb-1">
          {items.map((x, i) => {
            const sel = pick.find((y) => y.id === x.id)
            return (
              <div key={x.id} className={`w-40 flex-none rounded-xl border p-2 transition ${sel ? 'border-brand-500 ring-2 ring-brand-500/30' : 'border-line'}`}>
                <button onClick={() => onOpen(x)} className="block w-full"><img src={mediaUrl(x.image_url)} alt="" loading="lazy" className="aspect-square w-full rounded-lg object-cover" /></button>
                <div className="mt-2 flex items-center justify-between"><ClassBadge cls={x.predicted_class} /><span className="text-[11px] tabular-nums text-muted">{pct(x.confidence, 0)}</span></div>
                <p className="mt-1 text-[11px] text-muted">{fmtDay(x.created_at)}{x.change ? ` · +${x.change.days_since_previous} d` : ' · first'}</p>
                {x.change?.risk_change > 0 && <Badge tone="red" className="mt-1">risk ↑</Badge>}
                <label className="mt-1.5 flex cursor-pointer items-center gap-1.5 text-[11px] text-ink2">
                  <input type="checkbox" checked={!!sel} onChange={() => toggle(x)} className="h-3.5 w-3.5 rounded border-line text-brand-600" /> compare
                </label>
                {i < items.length - 1 && <ArrowRight className="sr-only" />}
              </div>
            )
          })}
        </div>
        {pick.length < 2 && items.length > 1 && <p className="flex items-center gap-1.5 text-xs text-muted"><GitCompareArrows className="h-3.5 w-3.5" /> Tick “compare” on two analyses to see them side by side.</p>}
      </div>
      {a && b && <div className="px-5 pb-5"><Compare a={a} b={b} /></div>}
      {g.latest_risk !== 'low' && <div className="px-5 pb-5"><FindCareCTA urgency={g.latest_risk} reason={`${g.site} lesion currently ${g.latest_risk} risk`} /></div>}
    </Card>
  )
}

export default function Timeline() {
  const ct = useChartTheme()
  const [params, setParams] = useSearchParams()
  const [q, setQ] = useState('')
  const [sel, setSel] = useState(null)
  const ref = params.get('patient')
  const patients = useAsync(() => historyApi.patients(), [])
  const tl = useAsync(() => (ref ? historyApi.timeline(ref) : Promise.resolve(null)), [ref])
  const [reminders, setReminders] = useState({})
  useEffect(() => { setReminders({}); if (ref) historyApi.spotReminders(ref).then((l) => setReminders(Object.fromEntries(l.map((r) => [r.site, r])))).catch(() => {}) }, [ref])
  const mapSites = useMemo(() => (tl.data?.groups || []).filter((g) => g.site !== 'unspecified').map((g) => ({ site: g.site, count: g.count, max_risk: g.latest_risk })), [tl.data])
  const due = Object.values(reminders).filter((r) => r.due).length
  const list = useMemo(() => (patients.data || []).filter((p) => p.patient_ref.toLowerCase().includes(q.toLowerCase())), [patients.data, q])
  useEffect(() => { if (!ref && patients.data?.length) setParams({ patient: patients.data[0].patient_ref }, { replace: true }) }, [ref, patients.data, setParams])

  return (
    <div className="animate-fadein space-y-6">
      <PageHeader eyebrow="Clinical" title="Lesion tracking" subtitle="Follow each patient's lesions over time. Analyses are grouped by body site, with risk trends, side-by-side comparison and alerts when risk increases.">
        <Link to="/moles"><Button variant="secondary"><MapPin className="h-4 w-4" /> Mole map</Button></Link>
        <Link to="/diary"><Button variant="secondary">Skin diary</Button></Link>
        <Link to="/predict"><Button>Add a follow-up image</Button></Link>
      </PageHeader>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,300px)_minmax(0,1fr)]">
        <Card className="h-fit lg:sticky lg:top-2">
          <CardHeader icon={UserRound} title="Patients" subtitle="Analyses saved with a patient ID" />
          <div className="p-3">
            <div className="relative mb-2"><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search patient ID…" className="input pl-9" /></div>
            {patients.loading && <Skeleton className="h-32" />}
            {patients.error && <ErrorAlert message={patients.error} onRetry={patients.reload} />}
            {patients.data && !patients.data.length && <p className="p-3 text-sm text-muted">No patients yet. Enter a <b>Patient ID</b> in the analysis form to start tracking.</p>}
            <div className="max-h-[60vh] space-y-1 overflow-y-auto">
              {list.map((p) => (
                <button key={p.patient_ref} onClick={() => setParams({ patient: p.patient_ref })} className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left transition ${ref === p.patient_ref ? 'bg-accent-soft' : 'hover:bg-subtle'}`}>
                  <div className="min-w-0 flex-1">
                    <p className={`truncate text-sm font-semibold ${ref === p.patient_ref ? 'text-accent' : 'text-ink'}`}>{p.patient_ref}</p>
                    <p className="truncate text-xs text-muted">{p.analyses} analyses · {p.sites.length} site{p.sites.length > 1 ? 's' : ''} · {timeAgo(p.last)}</p>
                  </div>
                  <RiskBadge risk={p.max_risk} short />
                </button>
              ))}
            </div>
          </div>
        </Card>
        <div className="space-y-6">
          {!ref && !patients.loading && <Card><EmptyState icon={CalendarClock} title="Select a patient" text="Analyses that include a Patient ID and body site appear here as a timeline." /></Card>}
          {tl.loading && ref && <Skeleton className="h-80" />}
          {tl.error && <ErrorAlert message={tl.error} onRetry={tl.reload} />}
          {tl.data && (
            <>
              <Card className="flex flex-wrap items-center gap-6 p-5">
                <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-accent-soft text-accent"><UserRound className="h-6 w-6" /></div>
                <div className="flex-1"><p className="text-lg font-bold text-ink">{tl.data.patient_ref}</p><p className="text-sm capitalize text-muted">{[tl.data.age && `${tl.data.age} years`, tl.data.sex].filter(Boolean).join(' · ') || 'No demographics'}</p></div>
                <div className="text-right text-sm"><p className="font-semibold text-ink">{tl.data.analyses} analyses</p><p className="text-muted">{tl.data.groups.length} body site{tl.data.groups.length > 1 ? 's' : ''}</p></div>
              </Card>
              {mapSites.length > 0 && (
                <Card>
                  <CardHeader icon={MapPin} title="Mole map" subtitle="Each tracked spot, coloured by its latest risk. Tap one to jump to its photos."
                    action={due ? <Badge tone="red">{due} spot{due > 1 ? 's' : ''} due for a new photo</Badge> : null} />
                  <div className="p-4"><BodyMap sites={mapSites} onSelect={(info) => document.getElementById(`site-${info.sources[0].replace(/\s+/g, '-')}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })} /></div>
                </Card>
              )}
              {tl.data.groups.map((g) => <SiteGroup key={g.site} g={g} onOpen={setSel} ct={ct} patientRef={tl.data.patient_ref} reminder={reminders[g.site]}
                onReminder={(r) => setReminders((x) => ({ ...x, [g.site]: r }))} />)}
            </>
          )}
        </div>
      </div>
      <PredictionDrawer item={sel} onClose={() => setSel(null)} />
    </div>
  )
}
