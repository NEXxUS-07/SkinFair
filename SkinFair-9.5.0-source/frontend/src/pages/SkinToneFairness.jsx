import { Gauge, HelpCircle, Palette, ShieldCheck, Zap } from 'lucide-react'
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Badge, Card, CardHeader, EmptyState, ErrorAlert, Skeleton } from '../components/ui'
import useAsync from '../hooks/useAsync'
import useChartTheme from '../hooks/useChartTheme'
import { metricsApi } from '../utils/api'
import { num, pct } from '../utils/classes'

// Fitzpatrick I-VI swatches (approximate, for orientation only)
const FST_COLOR = { 1: '#F6E0CF', 2: '#EBC6A8', 3: '#D4A27A', 4: '#B07A52', 5: '#7E5236', 6: '#4A2E1F' }
const ITA_COLOR = { 'very light': '#F3DCC8', light: '#E6BF9F', intermediate: '#CC9C76', tan: '#A87552', brown: '#76492F', dark: '#45291B' }
const Swatch = ({ c }) => <span className="inline-block h-3 w-3 rounded-full ring-1 ring-black/10" style={{ background: c }} />

function Stat({ label, value, sub }) {
  return <div className="rounded-2xl bg-subtle p-3"><p className="text-xs text-muted">{label}</p><p className="text-xl font-medium text-ink tabular-nums">{value}</p>{sub && <p className="text-[11px] text-muted">{sub}</p>}</div>
}

function ClinicalPhotos({ d, ct }) {
  const types = Object.keys(d.deployed_skin_condition_model.per_skin_type)
  const chart = types.map((t) => ({
    fst: `Type ${['', 'I', 'II', 'III', 'IV', 'V', 'VI'][t]}`,
    'Deployed model': d.deployed_skin_condition_model.per_skin_type[t].auroc,
    'Class-balanced head': d.mitigation.class_balanced.per_skin_type[t]?.auroc,
    'Skin-type-balanced head': d.mitigation.skin_type_balanced.per_skin_type[t]?.auroc,
    ...(d.mitigation.v912_fitz_pad ? { 'Used since 9.12': d.mitigation.v912_fitz_pad.per_skin_type[t]?.auroc } : {}),
  }))
  const v912 = d.mitigation.v912_fitz_pad
  const dep = d.deployed_skin_condition_model
  const best = d.deployed_malignancy_head ? d.mitigation[d.deployed_malignancy_head] : null
  return (
    <Card>
      <CardHeader icon={Palette} title="Clinical photos by Fitzpatrick skin type (I–VI)"
        subtitle={`${d.dataset.images.toLocaleString()} Fitzpatrick17k photos with dermatologist-labelled skin type · ${d.dataset.malignant} malignant`} />
      <div className="grid gap-6 p-5 xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        <div>
          <p className="mb-2 text-sm font-medium text-ink">Malignancy detection (AUROC) per skin type</p>
          <div className="h-72">
            <ResponsiveContainer>
              <BarChart data={chart} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={ct.grid} vertical={false} />
                <XAxis dataKey="fst" tick={{ fontSize: 11, fill: ct.axis }} axisLine={false} tickLine={false} />
                <YAxis domain={[0.5, 1]} tick={{ fontSize: 11, fill: ct.axis }} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={ct.tooltip} formatter={(v) => num(v, 3)} cursor={{ fill: ct.cursor }} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey="Deployed model" fill={ct.before} radius={[6, 6, 0, 0]} isAnimationActive={false} />
                <Bar dataKey="Class-balanced head" fill="#D9D24A" radius={[6, 6, 0, 0]} isAnimationActive={false} />
                <Bar dataKey="Skin-type-balanced head" fill={ct.after} radius={[6, 6, 0, 0]} isAnimationActive={false} />
                {v912 && <Bar dataKey="Used since 9.12" fill="#2F54D6" radius={[6, 6, 0, 0]} animationDuration={900} />}
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <Stat label="Deployed: worst skin type AUROC" value={num(dep.worst_auroc, 3)} sub={`gap ${num(dep.auroc_gap, 3)} between types`} />
            {best && <Stat label="New head: worst skin type AUROC" value={num(best.worst_auroc, 3)} sub={`gap ${num(best.auroc_gap, 3)}`} />}
          </div>
          <p className="text-sm text-ink2">
            {v912
              ? <>Since 9.12 the check for phone photos is also trained on <b>PAD-UFES-20</b> (2,298 smartphone photos of biopsy-proven skin cancers and moles). On photos it never saw it scores <b>{num(v912.overall_auroc, 3)}</b> on Fitzpatrick17k (worst skin type {num(v912.worst_auroc, 3)}) and <b>{num(v912.pad_ufes_20_auroc, 3)}</b> on PAD-UFES-20 phone photos (was {num(v912.pad_ufes_20_auroc_before, 3)}). PAD-UFES-20 is mostly light skin (73 photos of types IV–VI), so Fitzpatrick17k stays the main check for darker skin.</>
              : d.deployed_malignancy_head
              ? <>A malignancy head trained with <b>{d.deployed_malignancy_head.replaceAll('_', ' ')}</b> weights raises the worst-served skin type&apos;s AUROC and is now used for clinical photos.</>
              : <>Re-weighting did not improve the worst-served skin type, so the deployed model is unchanged.</>}
          </p>
          <div>
            <p className="mb-2 text-sm font-medium text-ink">Image-type gate: photos correctly recognised as skin</p>
            <table className="w-full text-sm">
              <thead><tr className="text-left text-[11px] uppercase tracking-wide text-muted"><th className="pb-1 font-medium">Type</th><th className="pb-1 text-right font-medium">n</th><th className="pb-1 text-right font-medium">Skin photo</th><th className="pb-1 text-right font-medium">Not skin</th></tr></thead>
              <tbody className="divide-y divide-line/70">
                {Object.entries(d.gate_routing).map(([t, g]) => (
                  <tr key={t}><td className="py-1.5"><span className="flex items-center gap-2"><Swatch c={FST_COLOR[t]} /> {['', 'I', 'II', 'III', 'IV', 'V', 'VI'][t]}</span></td>
                    <td className="py-1.5 text-right tabular-nums text-muted">{g.n}</td><td className="py-1.5 text-right tabular-nums text-ink">{pct(g.skin_photo)}</td>
                    <td className={`py-1.5 text-right tabular-nums ${g.not_skin > 0.05 ? 'text-red-600' : 'text-ink2'}`}>{pct(g.not_skin)}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </Card>
  )
}

function Dermoscopic({ d }) {
  const train = d.train_distribution
  const total = Object.values(train).reduce((a, b) => a + b, 0) || 1
  return (
    <Card>
      <CardHeader icon={Gauge} title="Dermoscopic images (HAM10000) by estimated skin tone" subtitle={d.method} />
      <div className="grid gap-6 p-5 lg:grid-cols-2">
        <div>
          <p className="mb-3 text-sm font-medium text-ink">Training images per tone group</p>
          <div className="space-y-2">
            {Object.entries(train).map(([g, n]) => (
              <div key={g} className="flex items-center gap-3 text-sm">
                <span className="flex w-28 items-center gap-2 capitalize text-ink2"><Swatch c={ITA_COLOR[g]} />{g}</span>
                <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-subtle"><div className="h-full rounded-full" style={{ width: `${(n / total) * 100}%`, background: ITA_COLOR[g] }} /></div>
                <span className="w-16 text-right tabular-nums text-muted">{n.toLocaleString()}</span>
              </div>
            ))}
          </div>
          <p className="mt-3 text-xs text-muted">HAM10000 comes from Austria and Australia: darker tones are almost absent, which limits how far these results generalise.</p>
        </div>
        <div className="overflow-x-auto">
          <p className="mb-3 text-sm font-medium text-ink">Deployed model on the test split</p>
          <table className="w-full text-sm">
            <thead><tr className="text-left text-[11px] uppercase tracking-wide text-muted"><th className="pb-1 font-medium">Group</th><th className="pb-1 text-right font-medium">n</th><th className="pb-1 text-right font-medium">Accuracy</th><th className="pb-1 text-right font-medium">Bal. acc.</th><th className="pb-1 text-right font-medium">Melanoma recall</th></tr></thead>
            <tbody className="divide-y divide-line/70">
              {Object.entries(d.test_per_group).map(([g, v]) => (
                <tr key={g} className={v.n < 30 ? 'text-muted' : ''}>
                  <td className="py-1.5"><span className="flex items-center gap-2 capitalize"><Swatch c={ITA_COLOR[g]} />{g}</span></td>
                  <td className="py-1.5 text-right tabular-nums">{v.n}</td>
                  <td className="py-1.5 text-right tabular-nums">{v.n ? pct(v.accuracy) : '—'}</td>
                  <td className="py-1.5 text-right tabular-nums">{v.balanced_accuracy != null ? pct(v.balanced_accuracy) : '—'}</td>
                  <td className="py-1.5 text-right tabular-nums">{v.melanoma_recall != null ? `${pct(v.melanoma_recall)} (${v.melanoma_n})` : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-2 text-xs text-muted">Grey rows have fewer than 30 images: too few for reliable estimates.{d.accuracy_gap_groups_n30 != null && <> Accuracy gap between groups with ≥ 30 images: <b>{pct(d.accuracy_gap_groups_n30)}</b>.</>}</p>
        </div>
      </div>
    </Card>
  )
}

function Uncertainty({ u }) {
  const t = u.test
  return (
    <Card>
      <CardHeader icon={HelpCircle} title={'"Not sure" detection'} subtitle="The model abstains when confidence is low, the two models disagree, the image is unfamiliar or the photo is poor" />
      <div className="grid gap-3 p-5 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Answered (coverage)" value={pct(t.coverage)} sub={`target ${pct(u.thresholds.coverage_target, 0)}`} />
        <Stat label="Accuracy when answered" value={pct(t.accuracy_answered)} sub={`vs ${pct(t.accuracy_all)} on all images`} />
        <Stat label="Accuracy of abstained cases" value={t.accuracy_abstained != null ? pct(t.accuracy_abstained) : '—'} sub="these are the hard ones" />
        <Stat label="Wrong answers caught" value={pct(t.errors_caught)} sub={`error-detection AUROC ${num(t.error_detection_auroc, 3)}`} />
      </div>
      {u.ood_check && (
        <div className="px-5 pb-5">
          <p className="mb-2 text-sm font-medium text-ink">Unfamiliar-image detector (flagged as "not sure")</p>
          <div className="flex flex-wrap gap-2">
            {Object.entries(u.ood_check).map(([k, v]) => <Badge key={k} tone={v.flagged > 0.8 ? 'green' : 'amber'}>{k.replaceAll('_', ' ')}: {pct(v.flagged, 0)} flagged</Badge>)}
          </div>
        </div>
      )}
    </Card>
  )
}

function Speed({ o }) {
  const p = o.test?.pytorch
  const d = o.test?.deployed_onnx
  if (!p || !d) return null
  return (
    <Card>
      <CardHeader icon={Zap} title="Faster inference (ONNX Runtime)" subtitle={o.variant} />
      <div className="grid gap-3 p-5 sm:grid-cols-4">
        <Stat label="Classifier time per image" value={`${Math.round(d.ms_per_image_tta)} ms`} sub={`was ${Math.round(p.ms_per_image_tta)} ms (${(p.ms_per_image_tta / d.ms_per_image_tta).toFixed(1)}× faster)`} />
        <Stat label="Test accuracy" value={pct(d.acc)} sub={`PyTorch ${pct(p.acc)}`} />
        <Stat label="Balanced accuracy" value={pct(d.bal_acc)} sub={`PyTorch ${pct(p.bal_acc)}`} />
        <Stat label="Macro-F1" value={num(d.macro_f1, 3)} sub={`PyTorch ${num(p.macro_f1, 3)}`} />
      </div>
    </Card>
  )
}

export default function SkinToneFairness() {
  const ct = useChartTheme()
  const r = useAsync(() => metricsApi.reliability(), [])
  if (r.loading) return <Skeleton className="h-96" />
  if (r.error) return <ErrorAlert message={r.error} onRetry={r.reload} />
  const { skin_tone: st, uncertainty: u, onnx: o } = r.data || {}
  if (!st && !u && !o) return <Card><EmptyState icon={ShieldCheck} title="No reliability results yet" text="Run ml/skin_tone_fairness.py, ml/calibrate_uncertainty.py and ml/export_onnx.py." /></Card>
  return (
    <div className="space-y-6">
      {st?.clinical_photos && <ClinicalPhotos d={st.clinical_photos} ct={ct} />}
      {st?.dermoscopic_ham10000 && <Dermoscopic d={st.dermoscopic_ham10000} />}
      {u && <Uncertainty u={u} />}
      {o && <Speed o={o} />}
    </div>
  )
}
