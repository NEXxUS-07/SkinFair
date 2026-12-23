import { useMemo, useState } from 'react'
import { BarChart3, Palette, Database, Download, Grid3X3, Image as ImageIcon, LineChart as LineIcon, Scale, Sparkles, TrendingDown, TrendingUp, Users } from 'lucide-react'
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, PolarAngleAxis, PolarGrid, PolarRadiusAxis, Radar, RadarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Badge, Card, CardHeader, ErrorAlert, PageHeader, Segmented, Skeleton, Tabs } from '../components/ui'
import useChartTheme from '../hooks/useChartTheme'
import { useMetrics } from '../hooks/useMetrics'
import { mediaUrl } from '../utils/api'
import { CLASS_META, num, pct } from '../utils/classes'
import SkinToneFairness from './SkinToneFairness'

function SummaryCard({ c }) {
  const good = c.improvement_pct >= 0
  return (
    <Card className="p-5">
      <div className="flex items-start justify-between gap-2">
        <p className="text-sm font-semibold text-ink">{c.metric}</p>
        <Badge tone={good ? 'green' : 'red'}>{good ? <TrendingDown className="h-3 w-3" /> : <TrendingUp className="h-3 w-3" />}{Math.abs(c.improvement_pct).toFixed(1)}%</Badge>
      </div>
      <p className="mt-1 text-xs text-muted">{c.description}</p>
      <div className="mt-4 flex items-end gap-6">
        <div><p className="text-[11px] font-medium uppercase text-muted">Before</p><p className="text-xl font-bold tabular-nums text-red-600 dark:text-red-400">{num(c.before)}</p></div>
        <div><p className="text-[11px] font-medium uppercase text-muted">After</p><p className="text-xl font-bold tabular-nums text-emerald-700 dark:text-emerald-400">{num(c.after)}</p></div>
        <p className="ml-auto text-[11px] text-muted">lower is fairer</p>
      </div>
    </Card>
  )
}

function RunTable({ runs, deployed }) {
  const rows = [
    ['Accuracy', 'accuracy', true], ['Balanced accuracy', 'balanced_accuracy', true], ['Macro F1', 'macro_f1', false],
    ['Macro AUC-ROC', 'macro_auc_roc', false], ['Min class recall', 'min_class_recall', true], ['Fairness score', 'fairness_score', false],
  ]
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[480px] text-sm">
        <thead className="text-left text-[11px] uppercase tracking-wide text-muted">
          <tr><th className="px-5 py-3 font-medium">Test-set metric</th><th className="px-5 py-3 text-right font-medium">Baseline</th><th className="px-5 py-3 text-right font-medium">Balanced</th><th className="px-5 py-3 text-right font-medium">Δ</th></tr>
        </thead>
        <tbody className="divide-y divide-line">
          {rows.map(([label, k, isPct]) => {
            const b = runs.baseline[k]
            const a = runs.balanced[k]
            const d = a - b
            return (
              <tr key={k}>
                <td className="px-5 py-2.5 font-medium text-ink">{label}</td>
                <td className="px-5 py-2.5 text-right tabular-nums text-muted">{isPct ? pct(b) : num(b)}</td>
                <td className="px-5 py-2.5 text-right font-semibold tabular-nums text-ink">{isPct ? pct(a) : num(a)}</td>
                <td className={`px-5 py-2.5 text-right text-xs font-semibold tabular-nums ${d >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}`}>{d >= 0 ? '+' : ''}{isPct ? `${(d * 100).toFixed(1)} pp` : d.toFixed(3)}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
      <p className="px-5 pb-4 pt-1 text-xs text-muted">Deployed: <span className="font-semibold text-ink2">{deployed}</span> · held-out test split, grouped by lesion (no leakage).</p>
    </div>
  )
}

function Confusion({ matrix, labels }) {
  const [hover, setHover] = useState(null)
  const rowSums = matrix.map((r) => r.reduce((a, b) => a + b, 0))
  return (
    <div className="overflow-x-auto p-5">
      <div className="mx-auto w-fit">
        <div className="flex">
          <div className="flex w-7 items-center justify-center"><span className="-rotate-90 whitespace-nowrap text-[11px] font-semibold uppercase tracking-wide text-muted">Actual</span></div>
          <div>
            <table className="border-separate border-spacing-1 text-xs">
              <thead><tr><th />{labels.map((l) => <th key={l} className="w-12 pb-1 font-semibold text-muted sm:w-14">{l}</th>)}</tr></thead>
              <tbody>
                {matrix.map((row, i) => (
                  <tr key={labels[i]}>
                    <th className="pr-2 text-right font-semibold text-muted">{labels[i]}</th>
                    {row.map((v, j) => {
                      const p = rowSums[i] ? v / rowSums[i] : 0
                      const diag = i === j
                      return (
                        <td key={j} onMouseEnter={() => setHover({ i, j, v, p })} onMouseLeave={() => setHover(null)}
                          className="h-11 w-12 cursor-default rounded-md text-center font-semibold tabular-nums transition-transform hover:scale-110 sm:w-14"
                          style={{ background: diag ? `rgba(26,86,176,${0.12 + p * 0.88})` : `rgba(220,38,38,${p > 0 ? 0.06 + p * 0.9 : 0.03})`, color: p > 0.45 ? '#fff' : undefined }}>
                          <span className={p > 0.45 ? '' : 'text-ink2'}>{v}</span>
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-2 text-center text-[11px] font-semibold uppercase tracking-wide text-muted">Predicted</p>
          </div>
        </div>
        <div className="mt-3 flex h-9 items-center justify-center text-sm">
          {hover ? (
            <p className="rounded-lg bg-ink px-3 py-1.5 text-xs text-surface">Actual <b>{labels[hover.i]}</b> → predicted <b>{labels[hover.j]}</b>: {hover.v} ({(hover.p * 100).toFixed(1)}% of {labels[hover.i]})</p>
          ) : <p className="text-xs text-muted">Hover a cell · blue = correct, red = confusion (intensity = row %)</p>}
        </div>
      </div>
    </div>
  )
}

function RocChart({ curves, classes, aucs, ct }) {
  const [hidden, setHidden] = useState({})
  const data = useMemo(() => {
    if (!curves) return []
    return curves[classes[0]].map((p, i) => ({ fpr: p.fpr, ...Object.fromEntries(classes.map((c) => [c, curves[c][i].tpr])) }))
  }, [curves, classes])
  if (!curves) return <p className="p-6 text-sm text-muted">ROC curves not available.</p>
  return (
    <div className="h-80 p-4">
      <ResponsiveContainer>
        <LineChart data={data} margin={{ top: 8, right: 16, bottom: 18, left: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke={ct.grid} />
          <XAxis dataKey="fpr" type="number" domain={[0, 1]} tickFormatter={(v) => v.toFixed(1)} tick={{ fontSize: 11, fill: ct.axis }} label={{ value: 'False positive rate', position: 'insideBottom', offset: -10, fontSize: 11, fill: ct.axis }} />
          <YAxis domain={[0, 1]} tickFormatter={(v) => v.toFixed(1)} tick={{ fontSize: 11, fill: ct.axis }} label={{ value: 'True positive rate', angle: -90, position: 'insideLeft', offset: 14, fontSize: 11, fill: ct.axis }} />
          <Tooltip contentStyle={ct.tooltip} formatter={(v, n) => [num(v, 3), `${n} (AUC ${num(aucs[n], 3)})`]} labelFormatter={(l) => `FPR ${num(l, 2)}`} />
          <Legend onClick={(e) => setHidden((h) => ({ ...h, [e.dataKey]: !h[e.dataKey] }))} wrapperStyle={{ fontSize: 12, cursor: 'pointer', paddingTop: 8 }}
            formatter={(v) => <span style={{ color: hidden[v] ? ct.grid : ct.label }}>{v} · {num(aucs[v], 3)}</span>} />
          {classes.map((c) => <Line key={c} type="monotone" dataKey={c} stroke={CLASS_META[c].color} strokeWidth={2} dot={false} hide={hidden[c]} />)}
        </LineChart>
      </ResponsiveContainer>
    </div>
  )
}

export default function Metrics() {
  const ct = useChartTheme()
  const { data, loading, error, reload } = useMetrics()
  const [tab, setTab] = useState('overview')
  const [metric, setMetric] = useState('recall')
  const [cmRun, setCmRun] = useState('balanced')
  const [rocRun, setRocRun] = useState('balanced')

  if (loading) return <div className="space-y-6"><Skeleton className="h-8 w-72" /><div className="grid gap-4 md:grid-cols-3">{[1, 2, 3].map((i) => <Skeleton key={i} className="h-32" />)}</div><Skeleton className="h-96" /></div>
  if (error) return <ErrorAlert message={error} onRetry={reload} />

  const bars = data.per_class.map((r) => ({ class: r.class, Before: r[`before_${metric}`], After: r[`after_${metric}`] }))
  const radar = data.per_class.map((r) => ({ class: r.class, Baseline: r.before_recall, Balanced: r.after_recall }))
  const eod = data.per_class.map((r) => ({ class: r.class, Before: r.before_eod, After: r.after_eod }))
  const aucs = Object.fromEntries(data.per_class.map((r) => [r.class, r[rocRun === 'balanced' ? 'after_auc_roc' : 'before_auc_roc']]))
  const ds = data.dataset || {}
  const dif = data.diffusion
  const rs = data.report_summary

  return (
    <div className="animate-fadein space-y-6">
      <PageHeader eyebrow="Research" title="Fairness & performance" subtitle="Baseline model (real data only) vs fairness-balanced model (real + diffusion-generated data), evaluated on the same held-out test set.">
        <a href={mediaUrl('/static/results/fairness_report.pdf')} target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 rounded-lg bg-surface px-3.5 py-2 text-sm font-medium text-ink2 ring-1 ring-inset ring-line hover:bg-subtle"><Download className="h-4 w-4" /> Full report (PDF)</a>
      </PageHeader>

      {rs && (
        <Card className="flex flex-wrap items-center gap-6 p-5">
          <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-br from-brand-500 to-brand-700 text-3xl font-black text-white shadow-glow">{rs.overall_fairness_grade}</div>
          <div className="min-w-[200px] flex-1">
            <p className="text-sm font-semibold text-ink">Overall fairness grade <span className="font-normal text-muted">(baseline: {rs.baseline_grade})</span></p>
            <p className="mt-1 text-sm text-muted">Balanced accuracy {rs.improvement_pct >= 0 ? 'improved' : 'changed'} by <b className="text-ink">{rs.improvement_pct.toFixed(1)}%</b>; most improved class <b className="text-ink">{rs.best_improved_class}</b> (+{(rs.best_improved_class_recall_gain * 100).toFixed(1)} pp recall); hardest class <b className="text-ink">{rs.worst_class}</b>.</p>
          </div>
          <div className="text-right text-xs text-muted"><p>McNemar p = <span className="font-semibold text-ink">{num(rs.mcnemar_overall_p, 4)}</span></p><p>{rs.significant_classes.length ? `Significant: ${rs.significant_classes.join(', ')}` : 'No class-level significance'}</p></div>
        </Card>
      )}

      <Tabs value={tab} onChange={setTab} tabs={[['overview', 'Overview', BarChart3], ['errors', 'Errors & ROC', Grid3X3], ['groups', 'Group fairness', Users], ['data', 'Data & synthesis', Database], ['skintone', 'Skin tone & reliability', Palette]]} />

      {tab === 'overview' && (
        <div className="space-y-6">
          <div className="grid gap-4 md:grid-cols-3">{data.summary_cards.map((c) => <SummaryCard key={c.key} c={c} />)}</div>
          <Card>
            <CardHeader icon={BarChart3} title="Per-class performance" subtitle="Grey = baseline · blue = fairness-balanced"
              action={<Segmented value={metric} onChange={setMetric} options={[['recall', 'Recall'], ['f1', 'F1'], ['precision', 'Precision'], ['auc_roc', 'AUC']]} />} />
            <div className="h-80 p-4">
              <ResponsiveContainer>
                <BarChart data={bars} margin={{ top: 8, right: 8, left: -12, bottom: 0 }} barGap={3}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={ct.grid} />
                  <XAxis dataKey="class" tick={{ fontSize: 12, fill: ct.label }} axisLine={false} tickLine={false} />
                  <YAxis domain={[0, 1]} tick={{ fontSize: 11, fill: ct.axis }} axisLine={false} tickLine={false} tickFormatter={(v) => `${Math.round(v * 100)}%`} />
                  <Tooltip contentStyle={ct.tooltip} cursor={{ fill: ct.cursor }} formatter={(v) => pct(v)} labelFormatter={(l) => `${l} — ${CLASS_META[l].full}`} />
                  <Legend wrapperStyle={{ fontSize: 12 }} formatter={(v) => <span className="text-ink2">{v}</span>} />
                  <Bar dataKey="Before" fill={ct.before} radius={[4, 4, 0, 0]} maxBarSize={28} />
                  <Bar dataKey="After" fill={ct.after} radius={[4, 4, 0, 0]} maxBarSize={28} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Card>
          <div className="grid gap-6 xl:grid-cols-2">
            <Card><CardHeader icon={Scale} title="Model comparison" subtitle="Overall test-set metrics" /><RunTable runs={data.runs} deployed={data.deployed_run} /></Card>
            <Card>
              <CardHeader icon={LineIcon} title="Recall radar" subtitle="A rounder, larger shape = fairer across classes" />
              <div className="h-80 p-2">
                <ResponsiveContainer>
                  <RadarChart data={radar} outerRadius="72%">
                    <PolarGrid stroke={ct.grid} />
                    <PolarAngleAxis dataKey="class" tick={{ fontSize: 12, fill: ct.label }} />
                    <PolarRadiusAxis domain={[0, 1]} tick={{ fontSize: 10, fill: ct.axis }} tickCount={5} />
                    <Radar name="Baseline" dataKey="Baseline" stroke={ct.before} fill={ct.before} fillOpacity={0.25} />
                    <Radar name="Balanced" dataKey="Balanced" stroke={ct.after} fill={ct.after} fillOpacity={0.3} />
                    <Legend wrapperStyle={{ fontSize: 12 }} formatter={(v) => <span className="text-ink2">{v}</span>} />
                    <Tooltip contentStyle={ct.tooltip} formatter={(v) => pct(v)} />
                  </RadarChart>
                </ResponsiveContainer>
              </div>
            </Card>
          </div>
        </div>
      )}

      {tab === 'errors' && (
        <div className="grid gap-6 xl:grid-cols-2">
          <Card>
            <CardHeader icon={Grid3X3} title="Confusion matrix" subtitle="Test split" action={<Segmented value={cmRun} onChange={setCmRun} options={[['baseline', 'Baseline'], ['balanced', 'Balanced']]} />} />
            <Confusion matrix={data.confusion_matrix[cmRun]} labels={data.confusion_matrix.labels} />
          </Card>
          <Card>
            <CardHeader icon={LineIcon} title="ROC curves (one-vs-rest)" subtitle="Click a legend entry to hide a class" action={<Segmented value={rocRun} onChange={setRocRun} options={[['baseline', 'Baseline'], ['balanced', 'Balanced']]} />} />
            <RocChart curves={data.roc_curves[rocRun]} classes={data.classes} aucs={aucs} ct={ct} />
          </Card>
        </div>
      )}

      {tab === 'groups' && (
        <div className="space-y-6">
          <div className="grid gap-4 md:grid-cols-4">
            {[['DPD · sex', 'dpd_sex'], ['EOD · sex', 'eod_sex'], ['DPD · age', 'dpd_age'], ['EOD · age', 'eod_age']].map(([l, k]) => (
              <Card key={k} className="p-4"><p className="text-xs text-muted">{l}</p><p className="mt-1 text-lg font-bold tabular-nums text-ink">{num(data.runs.baseline[k])} → <span className="text-accent">{num(data.runs.balanced[k])}</span></p></Card>
            ))}
          </div>
          <Card>
            <CardHeader icon={Users} title="Equal-opportunity gap per class (male vs female)" subtitle="|TPR(male) − TPR(female)| on test images of each class · lower is fairer" />
            <div className="h-80 p-4">
              <ResponsiveContainer>
                <BarChart data={eod} margin={{ top: 8, right: 8, left: -12, bottom: 0 }} barGap={3}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={ct.grid} />
                  <XAxis dataKey="class" tick={{ fontSize: 12, fill: ct.label }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fontSize: 11, fill: ct.axis }} axisLine={false} tickLine={false} />
                  <Tooltip contentStyle={ct.tooltip} cursor={{ fill: ct.cursor }} formatter={(v) => num(v)} />
                  <Legend wrapperStyle={{ fontSize: 12 }} formatter={(v) => <span className="text-ink2">{v}</span>} />
                  <Bar dataKey="Before" fill={ct.before} radius={[4, 4, 0, 0]} maxBarSize={28} />
                  <Bar dataKey="After" fill={ct.after} radius={[4, 4, 0, 0]} maxBarSize={28} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Card>
          <Card className="p-5 text-sm text-ink2">
            <p className="font-semibold text-ink">How these are measured</p>
            <p className="mt-1 text-muted">HAM10000 has no skin-tone labels, so patient sex and age group (&lt;40, 40–59, 60+) are the sensitive attributes. Demographic parity difference (DPD) is the spread of predicted-class rates across groups; equal opportunity difference (EOD) is the spread of true-positive rates. Both are averaged over the 7 classes.</p>
          </Card>
        </div>
      )}

      {tab === 'skintone' && <SkinToneFairness />}
      {tab === 'data' && (
        <div className="space-y-6">
          <div className="grid gap-6 xl:grid-cols-2">
            <Card>
              <CardHeader icon={Database} title="Training-set balance" subtitle={`Strategy: ${data.balancing_strategy || '—'} · per-epoch class quotas`} />
              <div className="overflow-x-auto p-5">
                <table className="w-full text-sm">
                  <thead className="text-left text-[11px] uppercase tracking-wide text-muted"><tr><th className="pb-2 font-medium">Class</th><th className="pb-2 text-right font-medium">Before</th><th className="pb-2 text-right font-medium">After</th><th className="pb-2 text-right font-medium">Synthetic</th></tr></thead>
                  <tbody className="divide-y divide-line">
                    {data.classes.map((c) => (
                      <tr key={c}>
                        <td className="py-2 font-medium text-ink"><span className="mr-2 inline-block h-2 w-2 rounded-full" style={{ background: CLASS_META[c].color }} />{c}</td>
                        <td className="py-2 text-right tabular-nums text-muted">{ds.before_balancing?.class_distribution?.[c] ?? '—'}</td>
                        <td className="py-2 text-right font-semibold tabular-nums text-ink">{ds.after_balancing?.class_distribution?.[c] ?? '—'}</td>
                        <td className="py-2 text-right tabular-nums text-accent">{data.real_vs_synthetic?.[c]?.synthetic ?? 0}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div className="mt-4 grid grid-cols-2 gap-3 text-sm">
                  <div className="rounded-xl bg-subtle p-3"><p className="text-xs text-muted">Imbalance ratio</p><p className="font-semibold text-ink">{num(ds.before_balancing?.imbalance_ratio, 1)} : 1 → {num(ds.after_balancing?.imbalance_ratio, 1)} : 1</p></div>
                  <div className="rounded-xl bg-subtle p-3"><p className="text-xs text-muted">ResNet-50 probe bal. acc.</p><p className="font-semibold text-ink">{data.probe ? `${pct(data.probe.before.balanced_accuracy)} → ${pct(data.probe.after.balanced_accuracy)}` : '—'}</p></div>
                </div>
              </div>
            </Card>
            <Card>
              <CardHeader icon={Sparkles} title="Synthetic image quality (DDPM)" subtitle={dif ? `${dif.n_synthetic} images at ${dif.resolution}px` : 'not evaluated yet'} />
              {dif ? (
                <div className="p-5">
                  <div className="grid grid-cols-3 gap-3 text-center">
                    <div className="rounded-xl bg-accent-soft p-3"><p className="text-xs text-accent">FID</p><p className="text-xl font-bold text-ink">{num(dif.overall_fid, 1)}</p></div>
                    <div className="rounded-xl bg-subtle p-3"><p className="text-xs text-muted">NN-SSIM</p><p className="text-xl font-bold text-ink">{num(dif.mean_ssim, 3)}</p></div>
                    <div className="rounded-xl bg-subtle p-3"><p className="text-xs text-muted">NN-PSNR</p><p className="text-xl font-bold text-ink">{num(dif.mean_psnr, 1)}</p></div>
                  </div>
                  <table className="mt-4 w-full text-sm">
                    <thead className="text-left text-[11px] uppercase tracking-wide text-muted"><tr><th className="pb-2 font-medium">Class</th><th className="pb-2 text-right font-medium">FID</th><th className="pb-2 text-right font-medium">SSIM</th><th className="pb-2 text-right font-medium">PSNR</th></tr></thead>
                    <tbody className="divide-y divide-line">
                      {Object.entries(dif.per_class).map(([c, v]) => (
                        <tr key={c}><td className="py-1.5 font-medium text-ink">{c}</td><td className="py-1.5 text-right tabular-nums text-ink2">{num(v.fid, 1)}</td><td className="py-1.5 text-right tabular-nums text-ink2">{num(v.ssim_nn, 3)}</td><td className="py-1.5 text-right tabular-nums text-ink2">{num(v.psnr_nn, 1)}</td></tr>
                      ))}
                    </tbody>
                  </table>
                  <p className="mt-3 text-xs text-muted">Reference FID between two halves of the real data: {num(dif.real_vs_real_fid, 1)}.</p>
                </div>
              ) : <p className="p-5 text-sm text-muted">Run ml/evaluate_fid.py to populate.</p>}
            </Card>
          </div>
          <Card>
            <CardHeader icon={ImageIcon} title="Exploratory data analysis" subtitle="Class imbalance and demographic mix in HAM10000" />
            <div className="grid gap-4 p-5 md:grid-cols-2">
              {['class_distribution', 'bias_by_sex', 'bias_by_age_group', 'age_per_class'].map((f) => (
                <img key={f} src={mediaUrl(`/static/results/eda_plots/${f}.png`)} alt={f} loading="lazy" className="w-full rounded-xl bg-white ring-1 ring-line" />
              ))}
            </div>
          </Card>
        </div>
      )}
    </div>
  )
}
