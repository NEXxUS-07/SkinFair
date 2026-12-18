import CandidateReport from '../components/CandidateReport'
import { AlertTriangle, BookOpen, Camera, Cpu, Database, FileBadge2, LineChart as LineIcon, ShieldCheck, Sparkles, Target } from 'lucide-react'
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Badge, Card, CardHeader, ErrorAlert, PageHeader, Skeleton } from '../components/ui'
import useAsync from '../hooks/useAsync'
import useChartTheme from '../hooks/useChartTheme'
import { metricsApi } from '../utils/api'
import { num, pct } from '../utils/classes'

const Row = ({ k, v }) => (
  <div className="flex items-start justify-between gap-4 border-b border-line py-2.5 text-sm last:border-0">
    <span className="text-muted">{k}</span><span className="text-right font-medium text-ink">{v ?? '—'}</span>
  </div>
)

export default function ModelCard() {
  const ct = useChartTheme()
  const { data, loading, error, reload } = useAsync(() => metricsApi.model(), [])
  if (loading) return <div className="space-y-4"><Skeleton className="h-8 w-64" /><div className="grid gap-4 md:grid-cols-4">{[1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-24" />)}</div><Skeleton className="h-80" /></div>
  if (error) return <ErrorAlert message={error} onRetry={reload} />
  const m = data.metrics || {}
  const ds = data.dataset || {}
  const hist = data.training_history || []
  const q = data.diffusion?.quality

  return (
    <div className="animate-fadein space-y-6">
      <PageHeader eyebrow="Research" title="Model card" subtitle="Transparent documentation of the deployed classifier and generator — what it is, how it was trained, how well it works and where it should not be used.">
        <Badge tone={data.status.classifier ? 'green' : 'red'}>{data.status.classifier ? 'Classifier online' : 'Classifier offline'}</Badge>
        <Badge tone={data.status.diffusion ? 'green' : 'amber'}>{data.status.diffusion ? 'Generator online' : 'Generator offline'}</Badge>
      </PageHeader>
      <CandidateReport />

      <div className="ember-hero-first grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {[['Test accuracy', pct(m.accuracy), Target], ['Balanced accuracy', pct(m.balanced_accuracy), ShieldCheck], ['Macro F1', num(m.macro_f1), LineIcon], ['Macro AUC-ROC', num(m.macro_auc_roc), FileBadge2]].map(([l, v, Icon]) => (
          <Card key={l} className="p-5"><div className="flex items-center justify-between"><p className="text-[13px] font-medium text-muted">{l}</p><Icon className="h-4 w-4 text-accent" /></div><p className="mt-2 text-[28px] font-bold leading-none text-ink tabular-nums">{v}</p></Card>
        ))}
      </div>

      <div className="grid gap-6 xl:grid-cols-3">
        <Card>
          <CardHeader icon={Cpu} title="Classifier" subtitle="Image → 7 lesion classes" />
          <div className="px-5 py-2">
            <Row k="Architecture" v={data.classifier.backbone} />
            <Row k="Parameters" v={data.classifier.parameters_m && `${data.classifier.parameters_m} M`} />
            <Row k="Input" v={data.classifier.img_size && `${data.classifier.img_size}×${data.classifier.img_size} RGB`} />
            <Row k="Calibration" v={data.classifier.temperature && `temperature ${data.classifier.temperature.toFixed(2)} (fitted on validation)`} />
            <Row k="Training data" v={data.deployed?.run === 'balanced' ? 'Real + synthetic (balanced)' : 'Real only (baseline)'} />
            <Row k="Inference" v="Softmax + 4-view TTA" />
            <Row k="Explainability" v="Grad-CAM · SHAP" />
            <Row k="Device" v={data.status.device?.toUpperCase()} />
            <Row k="Fairness score" v={num(data.fairness, 3)} />
          </div>
        </Card>
        <Card>
          <CardHeader icon={Sparkles} title="Synthetic generator" subtitle="Class-conditional DDPM" />
          <div className="px-5 py-2">
            <Row k="Architecture" v="U-Net + class embedding" />
            <Row k="Parameters" v={data.diffusion.parameters_m && `${data.diffusion.parameters_m} M`} />
            <Row k="Resolution" v={data.diffusion.img_size && `${data.diffusion.img_size} px`} />
            <Row k="Trained epochs" v={data.diffusion.epoch} />
            <Row k="Schedule" v="1000-step linear · DDIM sampling" />
            <Row k="Guidance" v="Classifier-free (w = 2)" />
            <Row k="FID (overall)" v={num(q?.overall_fid, 1)} />
            <Row k="NN-SSIM / PSNR" v={q ? `${num(q.mean_ssim, 3)} / ${num(q.mean_psnr, 1)} dB` : null} />
          </div>
        </Card>
        <Card>
          <CardHeader icon={Database} title="Dataset" subtitle="HAM10000 (ISIC 2018)" />
          <div className="px-5 py-2">
            <Row k="Images" v={ds.overall?.total?.toLocaleString()} />
            <Row k="Classes" v="7 (akiec, bcc, bkl, df, mel, nv, vasc)" />
            <Row k="Imbalance" v={ds.overall && `${num(ds.overall.imbalance_ratio, 1)} : 1 (nv : df)`} />
            <Row k="Split" v="70 / 15 / 15, grouped by lesion" />
            <Row k="Train / val / test" v={ds.train && `${ds.train.total} / ${ds.val.total} / ${ds.test.total}`} />
            <Row k="Sex (M / F)" v={ds.sex && `${ds.sex.male} / ${ds.sex.female}`} />
            <Row k="Licence" v="CC BY-NC 4.0" />
          </div>
        </Card>
      </div>

      {data.screening && (
        <Card>
          <CardHeader icon={Camera} title="Skin screening (runs before every analysis)" subtitle={`${data.screening.backbone} image embeddings + two trained linear heads`} />
          <div className="grid gap-6 p-5 lg:grid-cols-2">
            <div>
              <p className="text-sm font-semibold text-ink">1 · Image-type gate</p>
              <p className="mt-0.5 text-xs text-muted">Dermoscopic lesion → lesion model · clinical skin / face photo → skin-condition model · anything else → rejected</p>
              <div className="mt-3 grid grid-cols-2 gap-3">
                <div className="rounded-xl bg-subtle p-3"><p className="text-xs text-muted">Test accuracy</p><p className="text-xl font-bold text-ink">{pct(data.screening.gate.accuracy)}</p></div>
                <div className="rounded-xl bg-subtle p-3"><p className="text-xs text-muted">Balanced accuracy</p><p className="text-xl font-bold text-ink">{pct(data.screening.gate.balanced_accuracy)}</p></div>
              </div>
              <div className="mt-3 space-y-1">{Object.entries(data.screening.gate.per_class).map(([c, v]) => <Row key={c} k={c.replace('_', ' ')} v={`recall ${pct(v.recall)} · n=${v.support}`} />)}</div>
            </div>
            <div>
              <p className="text-sm font-semibold text-ink">2 · Skin-condition classifier (24 classes)</p>
              <p className="mt-0.5 text-xs text-muted">23 DermNet categories + healthy skin · {data.screening.skin_conditions.n_train.toLocaleString()} train / {data.screening.skin_conditions.n_test.toLocaleString()} test photos</p>
              <div className="mt-3 grid grid-cols-3 gap-3">
                <div className="rounded-xl bg-subtle p-3"><p className="text-xs text-muted">Top-1</p><p className="text-xl font-bold text-ink">{pct(data.screening.skin_conditions.accuracy)}</p></div>
                <div className="rounded-xl bg-subtle p-3"><p className="text-xs text-muted">Top-3</p><p className="text-xl font-bold text-ink">{pct(data.screening.skin_conditions.top3_accuracy)}</p></div>
                <div className="rounded-xl bg-subtle p-3"><p className="text-xs text-muted">Balanced</p><p className="text-xl font-bold text-ink">{pct(data.screening.skin_conditions.balanced_accuracy)}</p></div>
              </div>
              <div className="mt-3 max-h-56 overflow-y-auto pr-1">
                {Object.entries(data.screening.skin_conditions.per_class).sort((a, b) => b[1]['f1-score'] - a[1]['f1-score']).map(([c, v]) => (
                  <div key={c} className="flex items-center gap-2 py-1 text-xs"><span className="w-56 truncate text-ink2" title={c}>{c}</span><div className="h-1.5 flex-1 rounded-full bg-subtle"><div className="h-full rounded-full bg-teal-500" style={{ width: `${v['f1-score'] * 100}%` }} /></div><span className="w-10 text-right tabular-nums text-muted">{num(v['f1-score'], 2)}</span></div>
                ))}
              </div>
            </div>
          </div>
        </Card>
      )}

      <Card>
        <CardHeader icon={LineIcon} title="Training curves" subtitle={`Deployed run: ${data.deployed?.run} · validation metrics per epoch`} />
        {hist.length ? (
          <div className="h-72 p-4">
            <ResponsiveContainer>
              <LineChart data={hist} margin={{ top: 8, right: 16, left: -12, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={ct.grid} />
                <XAxis dataKey="epoch" tick={{ fontSize: 11, fill: ct.axis }} />
                <YAxis domain={[0, 1]} tick={{ fontSize: 11, fill: ct.axis }} />
                <Tooltip contentStyle={ct.tooltip} formatter={(v) => num(v, 3)} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Line dataKey="train_acc" name="Train acc" stroke="#94A3B8" strokeWidth={2} dot={false} />
                <Line dataKey="val_acc" name="Val acc" stroke={ct.after} strokeWidth={2} dot={false} />
                <Line dataKey="val_bal_acc" name="Val balanced acc" stroke="#16A34A" strokeWidth={2} dot={false} />
                <Line dataKey="val_macro_f1" name="Val macro-F1" stroke="#D97706" strokeWidth={2} dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        ) : <p className="p-5 text-sm text-muted">No training history available.</p>}
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader icon={BookOpen} title="Intended use" />
          <ul className="list-disc space-y-2 py-4 pl-10 pr-5 text-sm text-ink2">
            <li>Decision support for clinicians and researchers reviewing <b>dermoscopic</b> images.</li>
            <li>Research into dataset bias, synthetic data augmentation and explainability.</li>
            <li>Triage prioritisation where a qualified clinician reviews every result.</li>
          </ul>
        </Card>
        <Card>
          <CardHeader icon={AlertTriangle} title="Limitations & out-of-scope use" />
          <ul className="list-disc space-y-2 py-4 pl-10 pr-5 text-sm text-ink2">
            <li>Not a medical device; not validated prospectively. Never use as a standalone diagnosis.</li>
            <li>Trained on HAM10000 (predominantly fair-skinned European patients) — performance on darker skin tones is unverified.</li>
            <li>The 7-class lesion model only covers HAM10000 classes; other photos are routed to the 24-class skin screen, which is broader but less specific (top-1 accuracy is modest — use the top-3 list).</li>
            <li>Clinical (non-dermoscopic) and phone photos are out of distribution.</li>
            <li>Synthetic images are low-resolution and used for dataset balancing only.</li>
          </ul>
        </Card>
      </div>
    </div>
  )
}
