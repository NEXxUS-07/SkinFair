import { useState } from 'react'
import { Activity, BarChart3, Clock, Download, HeartPulse, ShieldCheck } from 'lucide-react'
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Button, Card, CardHeader, ErrorAlert, PageHeader, Segmented, Skeleton } from '../components/ui'
import useAsync from '../hooks/useAsync'
import useChartTheme from '../hooks/useChartTheme'
import api, { download, errorMessage } from '../utils/api'
import { useToast } from '../context/ToastContext'

const RISK = { high: '#EF4444', medium: '#EAB308', low: '#22C55E' }
const pct = (v) => (v == null ? '–' : `${Math.round(v * 100)}%`)

/** Clinic analytics: workload over time, risk and diagnosis mix, review turnaround, busiest hours, AI self-test. */
export default function Analytics() {
  const [days, setDays] = useState(30)
  const t = useChartTheme()
  const toast = useToast()
  const { data: d, loading, error, reload } = useAsync(() => api.get('/analytics', { params: { days } }).then((r) => r.data), [days])
  const { data: st } = useAsync(() => api.get('/self-test').then((r) => r.data).catch(() => null), [])
  const csv = async () => {
    try { download((await api.get('/analytics/export.csv', { params: { days }, responseType: 'blob' })).data, `skinfair-analytics-${days}d.csv`) } catch (e) { toast.error('Export failed', errorMessage(e)) }
  }
  const axis = { stroke: t.axis, fontSize: 11, tickLine: false, axisLine: false }
  return (
    <div className="animate-fadein space-y-6">
      <PageHeader eyebrow="Workspace" title="Analytics" subtitle="How your clinic uses SkinFair: workload, findings, doctor reviews and busy times.">
        <Segmented size="md" value={days} onChange={setDays} options={[[7, '7 days'], [30, '30 days'], [90, '90 days'], [365, 'Year']]} />
        <Button variant="secondary" onClick={csv}><Download className="h-4 w-4" /> CSV</Button>
      </PageHeader>
      {error && <ErrorAlert message={error} onRetry={reload} />}
      {loading || !d ? <Skeleton className="h-96" /> : (
        <>
          <div className="ember-hero-first grid grid-cols-2 gap-4 lg:grid-cols-5">
            {[['Analyses', d.total, Activity], ['High risk', d.risk_mix.high, HeartPulse], ['Reviewed', d.reviews.reviewed, ShieldCheck],
              ['Doctor agreement', pct(d.reviews.agreement), ShieldCheck], ['Median review time', d.reviews.median_turnaround_hours == null ? '–' : `${d.reviews.median_turnaround_hours} h`, Clock]].map(([l, v, I]) => (
              <Card key={l} className="p-4"><div className="flex items-center gap-2 text-xs text-muted"><I className="h-4 w-4 text-accent" /> {l}</div><p className="mt-1 text-2xl font-extrabold tabular-nums text-ink">{v}</p></Card>
            ))}
          </div>
          <Card>
            <CardHeader icon={BarChart3} title="Analyses per day" subtitle="Stacked by risk level" />
            <div className="h-72 p-4">
              <ResponsiveContainer>
                <AreaChart data={d.series}>
                  <CartesianGrid stroke={t.grid} vertical={false} />
                  <XAxis dataKey="date" {...axis} tickFormatter={(v) => v.slice(5)} minTickGap={24} />
                  <YAxis {...axis} allowDecimals={false} width={30} />
                  <Tooltip contentStyle={t.tooltip} />
                  {['low', 'medium', 'high'].map((k) => <Area key={k} type="monotone" dataKey={k} name={`${k} risk`} stackId="1" stroke={RISK[k]} fill={RISK[k]} fillOpacity={0.35} />)}
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </Card>
          {d.accuracy_weeks?.length > 0 && (
            <Card data-testid="accuracy-over-time">
              <CardHeader icon={BarChart3} title="AI accuracy over time" subtitle="Per week: how often doctors agreed with the AI (reviewed cases), and the share of photos the AI was not sure about" />
              <div className="h-64 p-4">
                <ResponsiveContainer>
                  <LineChart data={d.accuracy_weeks.map((w) => ({ ...w, agreement: w.agreement == null ? null : Math.round(w.agreement * 100), not_sure: w.not_sure_share == null ? null : Math.round(w.not_sure_share * 100) }))}>
                    <CartesianGrid stroke={t.grid} vertical={false} />
                    <XAxis dataKey="week" {...axis} tickFormatter={(v) => v.slice(5)} />
                    <YAxis {...axis} domain={[0, 100]} unit="%" width={40} />
                    <Tooltip contentStyle={t.tooltip} formatter={(v, n) => [`${v}%`, n]} />
                    <Line type="monotone" dataKey="agreement" name="Doctors agreed" stroke="#10b981" strokeWidth={2.5} connectNulls dot />
                    <Line type="monotone" dataKey="not_sure" name="Not sure" stroke="#f59e0b" strokeWidth={2} strokeDasharray="4 3" connectNulls dot />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </Card>
          )}
          <div className="grid gap-6 lg:grid-cols-3">
            <Card>
              <CardHeader title="Risk mix" />
              <div className="h-60 p-4">
                <ResponsiveContainer>
                  <PieChart><Pie data={Object.entries(d.risk_mix).map(([k, v]) => ({ name: `${k} risk`, value: v, k }))} dataKey="value" innerRadius={55} outerRadius={85} paddingAngle={2}>
                    {Object.keys(d.risk_mix).map((k) => <Cell key={k} fill={RISK[k]} />)}</Pie><Tooltip contentStyle={t.tooltip} /></PieChart>
                </ResponsiveContainer>
              </div>
            </Card>
            <Card>
              <CardHeader title="Busiest hours" subtitle="Analyses by hour of day" />
              <div className="h-60 p-4">
                <ResponsiveContainer>
                  <BarChart data={d.busiest_hours}><XAxis dataKey="hour" {...axis} interval={3} /><YAxis {...axis} allowDecimals={false} width={26} />
                    <Tooltip contentStyle={t.tooltip} cursor={{ fill: t.cursor }} /><Bar dataKey="count" name="analyses" fill={t.after} radius={[4, 4, 0, 0]} /></BarChart>
                </ResponsiveContainer>
              </div>
            </Card>
            <Card>
              <CardHeader title="Busiest days" />
              <div className="h-60 p-4">
                <ResponsiveContainer>
                  <BarChart data={d.weekdays}><XAxis dataKey="day" {...axis} /><YAxis {...axis} allowDecimals={false} width={26} />
                    <Tooltip contentStyle={t.tooltip} cursor={{ fill: t.cursor }} /><Bar dataKey="count" name="analyses" fill={t.after} radius={[4, 4, 0, 0]} /></BarChart>
                </ResponsiveContainer>
              </div>
            </Card>
          </div>
          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader title="Findings" subtitle="Most frequent AI results" />
              <ul className="divide-y divide-line">
                {d.diagnoses.length === 0 && <li className="p-5 text-sm text-muted">No analyses in this period.</li>}
                {d.diagnoses.map((x) => (
                  <li key={x.class} className="flex items-center gap-3 px-5 py-2.5 text-sm"><span className="flex-1 text-ink">{x.name}</span>
                    <span className="h-2 w-32 overflow-hidden rounded-full bg-subtle"><span className="block h-full rounded-full bg-brand-500" style={{ width: `${(x.count / Math.max(1, d.total)) * 100}%` }} /></span>
                    <span className="w-10 text-right font-semibold tabular-nums text-ink">{x.count}</span></li>
                ))}
              </ul>
            </Card>
            <Card>
              <CardHeader title="Check-ups and AI health" />
              <div className="grid grid-cols-3 gap-3 p-5 text-center">
                {Object.entries(d.appointments).filter(([k]) => k !== 'declined').map(([k, v]) => (
                  <div key={k} className="rounded-2xl bg-subtle p-3"><p className="text-xl font-bold tabular-nums text-ink">{v}</p><p className="text-xs capitalize text-muted">{k}</p></div>
                ))}
              </div>
              {st?.at && (
                <div className={`mx-5 mb-5 rounded-2xl p-4 text-sm ${st.ok ? 'bg-emerald-50 text-emerald-800 dark:bg-emerald-500/10 dark:text-emerald-200' : 'bg-red-50 text-red-800 dark:bg-red-500/10 dark:text-red-200'}`}>
                  <p className="font-bold">Nightly AI self-test: {st.ok ? 'passed' : 'failed'}</p>
                  <p>{st.correct}/{st.checked} reference photos correct · slowest {st.slowest_seconds ?? '–'} s · {new Date(st.at).toLocaleString()}</p>
                  {st.error && <p className="mt-1">{st.error}</p>}
                </div>
              )}
            </Card>
          </div>
        </>
      )}
    </div>
  )
}
