import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { quickCheck } from '../utils/quickcheck'
import SpotFinder from '../components/SpotFinder'
import SimilarCases from '../components/SimilarCases'
import TreatmentButton from '../components/TreatmentPanel'
import LocationView from '../components/LocationView'
import MedsiglipOpinion from '../components/MedsiglipOpinion'
import PdfButton from '../components/PdfButton'
import PhotoHelper from '../components/PhotoHelper'
import { cameraSupported } from '../utils/camera'
import { notify } from '../utils/desktop'
import { useDropzone } from 'react-dropzone'
import { lazy, Suspense } from 'react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import {
  AlertTriangle, Lightbulb, Ban, Bandage, Crosshair, Scissors, BookOpen, BookmarkCheck, Camera, Microscope, BookmarkPlus, Brain, CheckCircle2, ClipboardList, FileImage, FileText, Flame, ImagePlus,
  ChevronDown, Columns2, Info, Loader2, MapPin, RotateCcw, Video, ScanSearch, ShieldCheck, Sparkles, Stethoscope, Trash2, UploadCloud, UserRound, WifiOff, XCircle,
} from 'lucide-react'
import { Bar, BarChart, Cell, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import ConfidenceGauge from '../components/ConfidenceGauge'
import FindCareCTA from '../components/FindCareCTA'
import ListenButton from '../components/ListenButton'
import ShareActions from '../components/ShareActions'
import { useAssistant } from '../context/AssistantContext'
import { summaryText } from '../utils/share'
import HeatmapViewer from '../components/HeatmapViewer'
import { Badge, Button, Card, CardHeader, ClassBadge, ErrorAlert, PageHeader, RiskBadge, Segmented, Skeleton, Tabs } from '../components/ui'
import { useToast } from '../context/ToastContext'
import useChartTheme from '../hooks/useChartTheme'
import usePrediction from '../hooks/usePrediction'
import { getLast, setLast } from '../utils/lastResult'
import { conditionsApi, errorMessage, historyApi, mediaUrl, predictApi, reviewApi } from '../utils/api'
import ExtraModels from '../components/ExtraModels'
import BodySitePicker from '../components/BodySitePicker'
import { explainResult } from '../utils/explainText'
import { CLASS_META, CLASSES, SITES, highRiskAlternatives, pct, pctRange } from '../utils/classes'
import UncertaintyBanner from '../components/UncertaintyBanner'
import { useAuth } from '../context/AuthContext'
import { SecondOpinion, SummaryCard } from '../components/AiExtras'
import { ReviewPanel, SecureShare, SpecialistConsult } from '../components/CaseTools'
import { CONDITIONS, IMAGE_TYPES, URGENCY, certaintyOf, skinLabel } from '../utils/conditions'
import { assessImage, shrinkImage } from '../utils/imageQuality'
import { BarList, BigNum, Caption, DotProgress, ECard } from '../components/EmberKit'
import { useTheme } from '../context/ThemeContext'
import PhotoGuide, { PhotoTips, guideSeen } from '../components/PhotoGuide'
import ResultStories, { AnimatedHeat, TwoAIs, STORY_ICONS } from '../components/ResultStories'

const LiveCamera = lazy(() => import('./LiveCamera'))

const MAX = 40 * 1024 * 1024 // big phone photos are shrunk before upload
const TOUCH = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches
const STAGES = ['Uploading image', 'Running EfficientNet classifier (4-view TTA)', 'Computing Grad-CAM heatmap', 'Estimating SHAP values']
export const ADVICE = {
  high: { icon: AlertTriangle, tone: 'red', title: 'Urgent specialist referral advised', text: 'Features are consistent with a malignant lesion. Refer for dermatology assessment and consider excision biopsy.' },
  medium: { icon: Stethoscope, tone: 'amber', title: 'Dermatology review advised', text: 'Pre-malignant features. Clinical review, treatment (e.g. cryotherapy) or biopsy should be considered.' },
  low: { icon: ShieldCheck, tone: 'green', title: 'Routine monitoring', text: 'Likely benign. Monitor for change in size, shape or colour (ABCDE) and re-image at follow-up.' },
}
const TONE_BOX = {
  red: 'bg-red-50 text-red-900 ring-red-200 dark:bg-red-500/10 dark:text-red-200 dark:ring-red-500/20',
  amber: 'bg-amber-50 text-amber-900 ring-amber-200 dark:bg-amber-500/10 dark:text-amber-200 dark:ring-amber-500/20',
  green: 'bg-emerald-50 text-emerald-900 ring-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-200 dark:ring-emerald-500/20',
}

function LoadingPanel({ progress }) {
  const [stage, setStage] = useState(0)
  useEffect(() => {
    const id = setInterval(() => setStage((s) => Math.min(s + 1, STAGES.length - 1)), 2000)
    return () => clearInterval(id)
  }, [])
  return (
    <Card className="overflow-hidden">
      <div className="relative h-1 overflow-hidden bg-accent-soft"><div className="absolute inset-y-0 w-1/3 animate-progress bg-brand-600" /></div>
      <div className="p-6">
        <p className="text-sm font-semibold text-ink">Analyzing lesion…</p>
        <div className="mb-6 mt-4 space-y-3">
          {STAGES.map((s, i) => (
            <div key={s} className={`flex items-center gap-3 text-sm transition-colors ${i <= stage ? 'text-ink' : 'text-muted'}`}>
              {i < stage ? <CheckCircle2 className="h-4 w-4 text-emerald-500" /> : i === stage ? <Loader2 className="h-4 w-4 animate-spin text-accent" /> : <span className="h-4 w-4 rounded-full border-2 border-line" />}
              {s}{i === 0 && progress > 0 && progress < 100 ? ` · ${progress}%` : ''}
            </div>
          ))}
        </div>
        <div className="grid gap-5 sm:grid-cols-[132px_1fr]"><Skeleton className="h-32 w-32 rounded-full" /><div className="space-y-3"><Skeleton className="h-6 w-2/3" /><Skeleton className="h-4 w-full" /><Skeleton className="h-4 w-5/6" /><Skeleton className="h-14 w-full" /></div></div>
      </div>
    </Card>
  )
}

function ProbChart({ scores, predicted }) {
  const ct = useChartTheme()
  const data = useMemo(() => CLASSES.map((c) => ({ c, name: CLASS_META[c].name, v: scores[c] })).sort((a, b) => b.v - a.v), [scores])
  return (
    <div className="h-64">
      <ResponsiveContainer>
        <BarChart data={data} layout="vertical" margin={{ left: 4, right: 52, top: 4, bottom: 4 }}>
          <XAxis type="number" domain={[0, 1]} hide />
          <YAxis type="category" dataKey="name" width={130} tick={{ fontSize: 12, fill: ct.label }} axisLine={false} tickLine={false} />
          <Tooltip formatter={(v) => pct(v, 2)} cursor={{ fill: ct.cursor }} contentStyle={ct.tooltip} />
          <Bar dataKey="v" radius={[0, 6, 6, 0]} barSize={14} animationDuration={900} background={{ fill: ct.cursor, radius: 6 }}>
            {data.map((d) => <Cell key={d.c} fill={CLASS_META[d.c].color} fillOpacity={d.c === predicted ? 1 : 0.45} />)}
            <LabelList dataKey="v" position="right" formatter={(v) => pct(v)} style={{ fontSize: 11, fill: ct.label, fontWeight: 600 }} />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  )
}

/** Server photo check: "Good photo" or what to fix, with Retake. */
function PhotoCheck({ c, onRetake }) {
  if (!c) return null
  if (c.loading) return <p className="mt-3 flex items-center gap-2 text-sm text-muted"><Loader2 className="h-4 w-4 animate-spin" /> Checking the photo…</p>
  if (c.ok && !c.issues.length) {
    return <p className="mt-3 flex items-center gap-2 rounded-2xl bg-emerald-50 px-3 py-2.5 text-sm font-semibold text-emerald-800 ring-1 ring-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-200 dark:ring-emerald-500/20"><CheckCircle2 className="h-4 w-4" /> Good photo for analysis</p>
  }
  return (
    <div role="status" ref={(el) => { if (el && !c.ok) el.scrollIntoView({ behavior: 'smooth', block: 'center' }) }} className={`mt-3 rounded-2xl p-3 text-sm ring-1 ${c.ok ? 'bg-amber-50 text-amber-900 ring-amber-200 dark:bg-amber-500/10 dark:text-amber-100 dark:ring-amber-500/20' : 'bg-red-50 text-red-900 ring-red-200 dark:bg-red-500/10 dark:text-red-100 dark:ring-red-500/20'}`}>
      <p className="flex items-center gap-2 font-bold"><AlertTriangle className="h-4 w-4" /> {c.ok ? 'Usable, but the result may be less reliable' : 'Retake this photo for a reliable result'}</p>
      <ul className="mt-1.5 list-disc space-y-0.5 pl-6">{c.issues.map((i) => <li key={i.code}>{i.advice}</li>)}</ul>
      <button type="button" onClick={onRetake} className="mt-2.5 inline-flex items-center gap-1.5 rounded-full bg-ink px-3.5 py-1.5 text-xs font-bold text-surface"><Camera className="h-3.5 w-3.5" /> Retake photo</button>
    </div>
  )
}

function QualityPanel({ q }) {
  if (!q) return null
  const tone = q.score >= 1 ? 'green' : q.score >= 0.75 ? 'amber' : 'red'
  return (
    <div className="mt-4 rounded-xl border border-line p-3">
      <div className="mb-2 flex items-center justify-between">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted">Image quality</p>
        <Badge tone={tone}>{q.score >= 1 ? 'Good' : q.score >= 0.75 ? 'Acceptable' : 'Poor'} · {Math.round(q.score * 100)}%</Badge>
      </div>
      <div className="grid grid-cols-2 gap-x-3 gap-y-1.5">
        {q.checks.map((c) => (
          <div key={c.key} className="flex items-center gap-1.5 text-xs" title={c.ok ? '' : c.hint}>
            {c.ok ? <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" /> : <XCircle className="h-3.5 w-3.5 text-amber-500" />}
            <span className="text-ink2">{c.label}</span><span className="ml-auto tabular-nums text-muted">{c.value}</span>
          </div>
        ))}
      </div>
      {q.checks.filter((c) => !c.ok).map((c) => <p key={c.key} className="mt-2 text-[11px] text-amber-700 dark:text-amber-300">• {c.hint}</p>)}
    </div>
  )
}

const LIB_SLUG = { mel: 'melanoma', bcc: 'basal-cell-carcinoma', akiec: 'actinic-keratosis', bkl: 'benign-keratosis', df: 'dermatofibroma', nv: 'melanocytic-nevus', vasc: 'vascular-lesion' }

function LibraryLink({ to, label = 'Full details, treatment & medicines' }) {
  return <Link to={to} className="inline-flex items-center gap-1.5 rounded-lg bg-surface px-3 py-1.5 text-xs font-semibold text-ink2 ring-1 ring-inset ring-line hover:bg-subtle hover:text-accent"><BookOpen className="h-3.5 w-3.5" /> {label}</Link>
}

function ShapPanel({ r, onUpdate }) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  useEffect(() => {
    if (r.shap_image_url || !r.id || busy) return
    setBusy(true)
    historyApi.shap(r.id).then(onUpdate).catch((e) => setErr(errorMessage(e))).finally(() => setBusy(false))
  }, [r.id]) // eslint-disable-line react-hooks/exhaustive-deps
  if (r.shap_image_url) return null
  return (
    <div className="flex items-center gap-3 rounded-xl border border-dashed border-line p-4 text-sm text-muted">
      {busy ? <><Loader2 className="h-4 w-4 animate-spin text-accent" /> Computing SHAP explanation (a few seconds on CPU)…</> : err ? <span className="text-red-600">SHAP failed: {err}</span> : null}
    </div>
  )
}

const LIGHT = {
  green: { ring: 'ring-emerald-200 dark:ring-emerald-500/30', bg: 'bg-emerald-50 dark:bg-emerald-500/10', dot: 'bg-emerald-500', text: 'text-emerald-900 dark:text-emerald-100', label: 'Looks harmless' },
  amber: { ring: 'ring-amber-200 dark:ring-amber-500/30', bg: 'bg-amber-50 dark:bg-amber-500/10', dot: 'bg-amber-500', text: 'text-amber-950 dark:text-amber-100', label: 'Have it checked' },
  red: { ring: 'ring-red-200 dark:ring-red-500/30', bg: 'bg-red-50 dark:bg-red-500/10', dot: 'bg-red-500', text: 'text-red-900 dark:text-red-100', label: 'See a dermatologist soon' },
}

/** One plain answer first: traffic light + one sentence. */
function TrafficLight({ r, alts, photo }) {
  const look = useTheme()?.uiStyle
  const meta = CLASS_META[r.predicted_class]
  const changed = r.change_check?.verdict === 'changed'
  const unsure = r.uncertainty?.status === 'uncertain' || r.low_confidence
  const level = r.risk_level === 'high' || alts.length ? 'red' : r.risk_level === 'medium' || unsure || changed ? 'amber' : 'green'
  const L = LIGHT[level]
  // 9.11: when the AI is not sure (and nothing serious is flagged) the answer is "Not sure", not a guess
  const notSure = r.uncertainty?.status === 'uncertain' && level !== 'red'
  const headline = notSure ? 'Not sure: see a doctor' : meta.full
  const sentence = notSure ? `The AI cannot give a reliable answer for this photo. Its best guess is ${meta.full.toLowerCase()}, but please have it checked by a doctor, or retake a sharper close-up in good light.` : {
    red: alts.length && r.risk_level !== 'high'
      ? `Most likely ${meta.name.toLowerCase()}, but ${CLASS_META[alts[0][0]].name.toLowerCase()} cannot be ruled out. Please see a dermatologist soon.`
      : `This looks like ${meta.full.toLowerCase()}, which can be serious. Please see a dermatologist soon, ideally within 2 weeks.`,
    amber: changed ? `This spot has changed since the last photo (${r.change_check.findings.join(', ').toLowerCase()}). Have it checked by a doctor.`
      : unsure ? `The AI is not sure about this photo. Have it checked by a doctor, or retake a sharper close-up.`
        : `This looks like ${meta.full.toLowerCase()}. It is usually not dangerous but should be checked by a doctor.`,
    green: `This looks like ${meta.full.toLowerCase()}, which is usually harmless. Keep an eye on it and check again if it changes.`,
  }[level]
  if (look === 'ember') {
    const DOT = { red: '#ef4444', amber: '#f59e0b', green: '#10b981' }[level]
    const top = Object.entries(r.all_class_scores || {}).sort((a, b) => b[1] - a[1]).slice(0, 3)
    return (
      <ECard dark className="relative overflow-hidden !p-5 animate-pop sm:!p-6" role="status" data-testid="ember-result">
        <div className="pointer-events-none absolute -right-20 -top-24 h-64 w-64 rounded-full blur-3xl" style={{ background: `${DOT}33` }} />
        <div className="relative flex items-start gap-4">
          {photo && <img src={photo} alt="" className="h-20 w-20 flex-none rounded-2xl object-cover ring-2 ring-white/10 sm:h-24 sm:w-24" />}
          <div className="min-w-0 flex-1">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1 text-[12px] font-bold ring-1 ring-white/10">
              <span className="h-2 w-2 rounded-full" style={{ background: DOT, boxShadow: `0 0 10px ${DOT}` }} />{L.label}
            </span>
            <h2 className="mt-2 text-[26px] font-extrabold leading-tight tracking-tight" data-testid="result-headline">{headline}</h2>
            <p className="mt-1 flex items-baseline gap-2 text-white/60" data-testid="likely-range">
              <span className="text-[34px] font-extrabold leading-none text-white"><BigNum value={r.confidence * 100} decimals={1} suffix="%" /></span>
              <span className="text-[12px] font-medium">likely{r.confidence_range ? ` · range ${pctRange(r.confidence, r.confidence_range)}` : ''}</span>
            </p>
          </div>
        </div>
        <div className="relative mt-4"><DotProgress value={r.confidence} n={30} dark /></div>
        <p className="relative mt-4 text-[15px] leading-relaxed text-white/85">{sentence}</p>
        {top.length > 1 && (
          <div className="relative mt-5 rounded-2xl bg-white/5 p-4 ring-1 ring-white/10">
            <Caption dark className="mb-3">Top possibilities</Caption>
            <BarList items={top.map(([c, v]) => ({ label: CLASS_META[c].name, value: Math.round(v * 100), total: 100, right: `${(v * 100).toFixed(1)}%` }))} />
          </div>
        )}
        <div className="relative mt-5 flex flex-wrap items-center gap-2">
          <ListenButton text={summaryText(r)} /><AskButton />{r.id && <PdfButton id={r.id} createdAt={r.created_at} className="!bg-white !px-3 !py-1.5 text-xs font-semibold !text-[#111] !ring-0" />}
        </div>
      </ECard>
    )
  }
  return (
    <div className={`rounded-[28px] p-5 ring-1 sm:p-6 ${L.bg} ${L.ring} ${L.text} animate-pop`} role="status">
      <div className="flex items-start gap-4">
        <div className="flex flex-none flex-col items-center gap-1.5 rounded-2xl bg-slate-900 px-2 py-2.5 shadow-inner" aria-hidden="true">
          {['red', 'amber', 'green'].map((c) => <span key={c} className={`h-4 w-4 rounded-full ${c === level ? `${LIGHT[c].dot} shadow-[0_0_14px_currentColor]` : 'bg-slate-700'}`} style={c === level ? { color: c === 'red' ? '#ef4444' : c === 'amber' ? '#f59e0b' : '#10b981' } : undefined} />)}
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-xs font-bold uppercase tracking-wider opacity-80">{L.label}</p>
          <h2 className="mt-0.5 text-2xl font-extrabold tracking-tight" data-testid="result-headline">{headline}</h2>
          <p className="mt-2 text-[15px] leading-relaxed">{sentence}</p>
          <p className="mt-1.5 text-sm font-semibold opacity-90" data-testid="likely-range">{pctRange(r.confidence, r.confidence_range)} likely{r.confidence_range ? ' (where the AI\'s models agree)' : ''}</p>
          <div className="mt-3 flex flex-wrap items-center gap-2"><ListenButton text={summaryText(r)} /><AskButton />{r.id && <PdfButton id={r.id} createdAt={r.created_at} className="!px-3 !py-1.5 text-xs font-semibold text-ink" />}</div>
        </div>
      </div>
    </div>
  )
}

/** Your photo next to real examples of the predicted condition (and of a serious one that cannot be ruled out). */
function Examples({ r, preview, alts }) {
  const rows = [[r.predicted_class, 'Typical examples of'], ...(alts.length ? [[alts[0][0], 'Cannot be ruled out:']] : [])]
  const [imgs, setImgs] = useState({})
  useEffect(() => {
    rows.forEach(([c]) => conditionsApi.images(LIB_SLUG[c]).then((d) => setImgs((m) => ({ ...m, [c]: d.images.filter((i) => i.kind === 'dermoscopy').slice(0, 3) }))).catch(() => {}))
  }, [r.id]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Card>
      <CardHeader icon={Columns2} title="Your photo vs typical examples" subtitle="Real dermatology pictures. Appearance varies; only a doctor can diagnose." />
      <div className="space-y-4 p-5">
        {rows.map(([c, label]) => (
          <div key={c}>
            <p className="mb-2 text-sm font-semibold text-ink">{label} <span style={{ color: CLASS_META[c].color }}>{CLASS_META[c].name}</span></p>
            <div className="grid grid-cols-4 gap-2">
              <figure><img src={preview || mediaUrl(r.image_url)} alt="Your photo" className="aspect-square w-full rounded-xl object-cover ring-2 ring-brand-500" /><figcaption className="mt-1 text-center text-[11px] font-bold text-accent">Your photo</figcaption></figure>
              {(imgs[c] || [null, null, null]).map((im, i) => (
                <figure key={im?.url || i}>{im ? <img src={mediaUrl(im.url)} alt={im.caption} loading="lazy" className="aspect-square w-full rounded-xl object-cover ring-1 ring-line" /> : <Skeleton className="aspect-square w-full rounded-xl" />}
                  <figcaption className="mt-1 truncate text-center text-[11px] text-muted">{im ? 'Example' : ''}</figcaption></figure>
              ))}
            </div>
          </div>
        ))}
        <TreatmentButton condition={r.predicted_class} />
        <LibraryLink to={`/library/${LIB_SLUG[r.predicted_class]}`} />
      </div>
    </Card>
  )
}

const Body3D = lazy(() => import('../components/Body3D'))
const SITE_NAME = { 'upper extremity': 'arm', 'lower extremity': 'leg' }

/** Where the analysed spot is on the body, on the 3D model, with what was found there. */
function BodyLocation({ r }) {
  const [site, setSite] = useState(r.lesion_site && r.lesion_site !== 'unknown' ? r.lesion_site : '')
  const meta = CLASS_META[r.predicted_class]
  const sites = site ? [{ site, count: 1, max_risk: r.risk_level }] : []
  return (
    <Card className="overflow-hidden">
      <CardHeader icon={MapPin} title="Where it is on the body" subtitle={site ? `${meta.full} on the ${SITE_NAME[site] || site}` : 'Choose where the spot is to see it on the body'} />
      <div className="grid gap-5 p-5 md:grid-cols-[minmax(0,1fr)_minmax(0,260px)]">
        <Suspense fallback={<Skeleton className="h-[380px]" />}>
          <Body3D sites={sites} focusSite={site || null} latestSite={site || null} height="h-[380px]" startLayer="avatar" />
        </Suspense>
        <div className="space-y-3 text-sm">
          <div className="rounded-2xl p-4 ring-1 ring-line" style={{ boxShadow: `inset 4px 0 0 ${meta.color}` }}>
            <p className="text-xs font-semibold uppercase tracking-wide text-muted">Finding</p>
            <p className="mt-0.5 text-base font-bold text-ink">{meta.full}</p>
            <p className="mt-1 text-muted">{pctRange(r.confidence, r.confidence_range)} likely · {r.risk_level} risk</p>
          </div>
          {!r.lesion_site && <p className="text-xs text-muted">Not recorded with the analysis. Pick it here to see it on the body:</p>}
          <div className="flex flex-wrap gap-1.5">
            {['face', 'scalp', 'neck', 'chest', 'abdomen', 'back', 'upper extremity', 'hand', 'lower extremity', 'foot'].map((s) => (
              <button key={s} type="button" onClick={() => setSite(s)} aria-pressed={site === s}
                className={`rounded-full px-2.5 py-1 text-xs font-semibold capitalize ring-1 ${site === s ? 'bg-accent-soft text-accent ring-brand-500' : 'text-ink2 ring-line hover:bg-subtle'}`}>{SITE_NAME[s] || s}</button>
            ))}
          </div>
          <p className="text-xs text-muted">Turn the body by dragging; switch to Anatomy or X-ray to see what lies under the skin there.</p>
        </div>
      </div>
    </Card>
  )
}

/** ABCDE rule measured on the photo. 9.8: from the AI lesion outline (trained on 10,015 dermatologist-drawn
 *  outlines) when installed: the border is drawn on the photo, the size is in mm once the photo's width is known. */
function AbcdeCheck({ r, preview, d, fieldMm, setFieldMm }) {
  const [mm, setMm] = useState(fieldMm || '')
  if (!d) return <div className="flex items-center gap-2 p-2 text-sm text-muted"><Loader2 className="h-4 w-4 animate-spin" /> Drawing the outline…</div>
  if (!d.available) return <p className="text-sm text-muted" data-testid="abcde-unavailable">{d.reason || 'The outline is not available for this photo.'}</p>
  const photo = preview || (r.image_url ? mediaUrl(r.image_url) : null)
  const polys = d.outlines || (d.outline ? [d.outline] : [])
  const trust = d.heat_trust
  return (
    <div data-testid="abcde-check">
      <p className="mb-3 text-xs text-muted">{d.method === 'AI outline' ? 'The AI drew the spot’s border and measured it.' : 'Measured on the photo by image analysis.'} {d.warning_signs} warning sign{d.warning_signs === 1 ? '' : 's'} · guidance, not a diagnosis.</p>
      <div className="grid gap-5 md:grid-cols-[200px_1fr]">
        {photo && polys.length > 0 && (
          <div>
            <div className="relative aspect-square w-full overflow-hidden rounded-2xl ring-1 ring-line">
              <img src={photo} alt="The spot with its measured outline" className="h-full w-full object-fill" />
              <svg viewBox="0 0 1 1" preserveAspectRatio="none" className="absolute inset-0 h-full w-full" data-testid="abcde-outline">
                {polys.map((o, i) => <polygon key={i} points={o.map(([x, y]) => `${x},${y}`).join(' ')} fill="rgba(34,211,238,0.12)" stroke="#22d3ee" strokeWidth="0.008" />)}
              </svg>
            </div>
            {d.touches_edge && <p className="mt-2 text-[11px] text-amber-700">The spot reaches the photo’s edge: take a photo with the whole spot in view for exact numbers.</p>}
          </div>
        )}
        <div className="space-y-2">
          <ul className="space-y-2">
            {d.items.map((i) => (
              <li key={i.key} className="flex items-start gap-3 rounded-2xl p-3 ring-1 ring-line">
                <span className={`flex h-9 w-9 flex-none items-center justify-center rounded-xl text-lg font-extrabold ${i.flag ? 'bg-red-50 text-red-600 dark:bg-red-500/10' : i.flag === false ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10' : 'bg-subtle text-muted'}`}>{i.key}</span>
                <div className="min-w-0"><p className="text-sm font-bold text-ink">{i.name} {i.flag && <span className="ml-1 text-xs font-semibold text-red-600">warning sign</span>}</p><p className="text-sm text-muted">{i.text}</p></div>
              </li>
            ))}
          </ul>
          {d.method === 'AI outline' && (
            <form className="flex flex-wrap items-center gap-2 rounded-2xl bg-subtle p-3 text-sm" onSubmit={(e) => { e.preventDefault(); setFieldMm(mm ? +mm : null) }}>
              <label htmlFor="field-mm" className="text-ink2">Photo width in mm</label>
              <input id="field-mm" type="number" min="1" max="200" step="0.5" value={mm} onChange={(e) => setMm(e.target.value)} placeholder="e.g. 20" className="w-24 rounded-lg border border-line bg-surface px-2 py-1 text-ink" />
              <Button size="sm" variant="secondary" type="submit">Measure</Button>
              <span className="w-full text-[11px] text-muted">A dermatoscope shows about 15–25 mm across; or photograph the spot next to a ruler.</span>
            </form>
          )}
          {trust && (
            <p className={`rounded-2xl p-3 text-sm ${trust.on_target ?? trust.inside >= 0.5 ? 'bg-emerald-50 text-emerald-800 dark:bg-emerald-500/10 dark:text-emerald-300' : 'bg-amber-50 text-amber-800 dark:bg-amber-500/10 dark:text-amber-300'}`} data-testid="heat-trust">
              <b>Heat map check:</b> {Math.round(trust.inside * 100)}% of the heat lies on the spot{trust.spot_share != null ? `, which covers ${Math.round(trust.spot_share * 100)}% of the photo` : ''}{trust.peak_inside ? '; its hottest point is on the spot' : '; its hottest point is off the spot'}. {(trust.on_target ?? trust.inside >= 0.5) ? 'The AI looked at the right place.' : 'The AI also looked at the skin around it: treat the result with more care.'}
            </p>
          )}
        </div>
      </div>
    </div>
  )
}


/** 9.11: plain-language reasons for the result. */
function WhyText({ r, abcd }) {
  const lines = explainResult(r, abcd)
  if (!lines.length) return null
  return (
    <Card className="p-5" data-testid="why-text">
      <p className="mb-2 flex items-center gap-2 text-sm font-bold text-ink"><Lightbulb className="h-4 w-4 text-amber-500" /> Why the AI says this</p>
      <ul className="space-y-1.5 text-sm leading-relaxed text-ink2">{lines.map((t) => <li key={t} className="flex gap-2"><span className="mt-2 h-1.5 w-1.5 flex-none rounded-full bg-brand-600" />{t}</li>)}</ul>
    </Card>
  )
}

/** Deep analysis, shown open on every lesion result: the heat map (where the AI looked) with the AI's spot outline,
 *  the outline and ABCD numbers, the spot finder and which everyday skin conditions the same photo resembles. */
function DeepAnalysis({ r, preview, can }) {
  const conds = (r.skin_conditions || []).filter((c) => c.probability >= 0.03).slice(0, 5)
  const outlineOn = r.id && can('lesion_outline')
  const [abcd, setAbcd] = useState(null)
  const [fieldMm, setFieldMm] = useState(null)
  useEffect(() => {
    if (!outlineOn) return
    let live = true
    setAbcd(null)
    reviewApi.abcde(r.id, fieldMm).then((d) => live && setAbcd(d)).catch(() => live && setAbcd({ available: false }))
    return () => { live = false }
  }, [r?.id, outlineOn, fieldMm])
  const views = [
    r.gradcam_image_url && ['heat', 'Heat map', Flame],
    outlineOn && ['outline', 'Outline & ABCD', ScanSearch],
    r.id && can('spot_finder') && ['spots', 'Spots', Crosshair],
    conds.length > 0 && ['skin', 'Skin conditions', Sparkles],
  ].filter(Boolean)
  const [view, setView] = useState(views[0]?.[0])
  if (!views.length || !can('deep_analysis')) return null
  const cur = views.some((v) => v[0] === view) ? view : views[0][0]
  const outlines = abcd?.method === 'AI outline' ? abcd.outlines : null
  return (<>
    <WhyText r={r} abcd={abcd} />
    <Card className="overflow-hidden" data-testid="deep-analysis">
      <div className="flex flex-wrap items-center justify-between gap-2 px-5 pt-4">
        <p className="flex items-center gap-2 text-sm font-bold text-ink"><Microscope className="h-4 w-4 text-accent" /> Deep analysis</p>
        <span className="text-[11px] text-muted">dermoscopic AI · explained</span>
      </div>
      <div className="px-5 pt-2"><Tabs value={cur} onChange={setView} tabs={views} /></div>
      <div className="p-5 pt-4">
        {cur === 'heat' && (
          <div data-testid="deep-heat">
            <p className="mb-3 text-xs text-muted">Red and yellow show where the AI looked to decide “{CLASS_META[r.predicted_class].name}”.{outlines ? ' The dashed cyan line is the spot’s border drawn by the outline AI.' : ''} Drag the slider to compare with the photo.</p>
            <HeatmapViewer image={preview || r.image_url} heatmap={r.gradcam_image_url} outlines={outlines} label={abcd?.heat_method} />
            {abcd?.heat_trust && <p className="mt-3 text-center text-xs font-semibold text-ink2" data-testid="heat-trust-short">{Math.round(abcd.heat_trust.inside * 100)}% of the heat is on the spot</p>}
            {(r.top_regions || []).length > 0 && (
              <div className="mt-3 flex flex-wrap gap-2">
                {r.top_regions.slice(0, 3).map((g, i) => <Badge key={i} tone="neutral">Area {i + 1} · {(g.share * 100).toFixed(0)}% of the evidence</Badge>)}
              </div>
            )}
          </div>
        )}
        {cur === 'outline' && <AbcdeCheck r={r} preview={preview} d={abcd} fieldMm={fieldMm} setFieldMm={setFieldMm} />}
        {cur === 'spots' && <SpotFinder id={r.id} image={preview || r.image_url} className="!bg-transparent !p-0" />}
        {cur === 'skin' && (
          <div data-testid="deep-skin">
            <p className="mb-3 text-xs text-muted">The skin-condition model (23 everyday conditions such as acne, ringworm, eczema, psoriasis, warts) also looked at this photo. It is trained on ordinary skin photos, so take it as “what else this resembles”.</p>
            {CONDITIONS[conds[0].name] && <p className="mb-3 rounded-xl bg-subtle p-3 text-sm text-ink2"><b className="text-ink">{skinLabel(conds[0].name)}:</b> {CONDITIONS[conds[0].name].text}</p>}
            <BarList items={conds.map((c) => ({ label: skinLabel(c.name), value: Math.round(c.probability * 100), total: 100, right: `${(c.probability * 100).toFixed(1)}%` }))} />
            <div className="mt-3 flex flex-wrap gap-2">
              {conds.slice(0, 2).map((c) => <LibraryLink key={c.name} to={`/library/${encodeURIComponent(c.name)}`} label={`About ${skinLabel(c.name).toLowerCase()}`} />)}
            </div>
          </div>
        )}
      </div>
      {r.id && <ExtraModels image={r.image_url} kind="dermoscopic" />}
    </Card>
  </>)
}

export function Results({ r, preview, onSave, onUpdate }) {
  const { can } = useAuth()
  const meta = CLASS_META[r.predicted_class]
  const alts = highRiskAlternatives(r)
  const advice = alts.length && r.risk_level === 'low'
    ? { icon: Stethoscope, tone: 'amber', title: 'Dermatology review advised', text: 'The top prediction is benign, but a high-risk lesion type cannot be excluded. A dermatologist should examine it (dermoscopy, and biopsy if needed).' }
    : ADVICE[r.risk_level]
  const [tab, setTab] = useState('overview')
  const [saving, setSaving] = useState(false)
  const toast = useToast()
  const save = async () => {
    setSaving(true)
    try { await onSave(); toast.success('Saved to patient history') } catch { toast.error('Could not save') } finally { setSaving(false) }
  }
  const AdviceIcon = advice.icon
  const { user } = useAuth()
  const [details, setDetails] = useState(['clinician', 'admin', 'super_admin'].includes(user?.role))
  const notSureRes = r.uncertainty?.status === 'uncertain' || r.low_confidence
  return (
    <div className="animate-fadein space-y-5">
      <TrafficLight r={r} alts={alts} photo={preview || (r.image_url ? mediaUrl(r.image_url) : null)} />
      <ResultStories cards={[
        r.gradcam_image_url && { key: 'heat', title: 'Heat map', icon: STORY_ICONS.heat, body: <AnimatedHeat photo={preview || mediaUrl(r.image_url)} heat={r.gradcam_image_url} /> },
        r.uncertainty?.opinions?.length > 1 && { key: 'ais', title: 'Second opinion: two AIs', icon: STORY_ICONS.ais, body: <TwoAIs u={r.uncertainty} /> },
        { key: 'means', title: notSureRes ? 'Best guess (not confirmed)' : 'What it means', icon: STORY_ICONS.means, body: <div>{notSureRes && <p className="mb-3 rounded-xl bg-amber-500/12 p-3 text-[13px] font-semibold leading-snug text-amber-800 dark:text-amber-200" data-testid="means-unsure">The AI is not sure. This is only its best guess: please have the spot checked by a doctor before treating it.</p>}<p className="text-[17px] font-bold text-ink">{meta.full}</p><p className="mt-2 text-[14px] leading-relaxed text-ink2">{r.description}</p><div className="mt-3 flex flex-wrap gap-2">{!notSureRes && <TreatmentButton condition={r.predicted_class} />}<LibraryLink to={`/library/${LIB_SLUG[r.predicted_class]}`} /></div></div> },
        { key: 'next', title: 'Next steps', icon: STORY_ICONS.next, body: <div className="space-y-3"><div className={`flex gap-3 rounded-xl p-3.5 ring-1 ${TONE_BOX[advice.tone]}`}><AdviceIcon className="mt-0.5 h-5 w-5 flex-none" /><div className="text-sm"><p className="font-semibold">{advice.title}</p><p className="mt-0.5 opacity-90">{advice.text}</p></div></div>{(r.risk_level !== 'low' || alts.length > 0) && <FindCareCTA urgency={r.risk_level === 'low' ? 'medium' : r.risk_level} reason={`AI finding: ${meta.full}`} />}</div> },
      ]} />
      <DeepAnalysis r={r} preview={preview} can={can} />
              {r.id && can('second_opinion') && <Card className="p-4"><MedsiglipOpinion id={r.id} mainClass={r.predicted_class} /></Card>}
      <BodyLocation r={r} />
      <Examples r={r} preview={preview} alts={alts} />
      <SimilarCases r={r} kind="dermoscopy" />
      <button type="button" onClick={() => setDetails((d) => !d)} aria-expanded={details}
        className="flex w-full items-center justify-center gap-2 rounded-full bg-surface py-3 text-sm font-bold text-ink shadow-card ring-1 ring-black/[.03] hover:bg-subtle dark:ring-line">
        <ChevronDown className={`h-4 w-4 transition ${details ? 'rotate-180' : ''}`} /> {details ? 'Hide details' : 'Show details: confidence, heat map, report'}
      </button>
      {details && <>
      <Card className="overflow-hidden">
        <div className="h-1" style={{ background: `linear-gradient(90deg, ${meta.color}, ${meta.color}55)` }} />
        {r.uncertainty?.status === 'uncertain' && <div className="mx-6 mt-6"><UncertaintyBanner u={r.uncertainty} /></div>}
        {r.second_opinion && <div className="mx-6 mt-4"><SecondOpinion so={r.second_opinion} /></div>}
        <div className="flex flex-col gap-6 p-6 sm:flex-row sm:items-center">
          <div className="flex flex-none flex-col items-center gap-1"><ConfidenceGauge value={r.confidence} color={meta.color} />{r.confidence_range && <span className="text-xs font-semibold text-muted">range {pctRange(r.confidence, r.confidence_range)}</span>}</div>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold uppercase tracking-wider text-muted">AI prediction</p>
            <h3 className="mt-1 text-xl font-bold tracking-tight text-ink">{meta.full}</h3>
            <div className="mt-2 flex flex-wrap items-center gap-2"><ClassBadge cls={r.predicted_class} /><RiskBadge risk={r.risk_level} />{r.patient_ref && <Badge><UserRound className="h-3 w-3" />{r.patient_ref}</Badge>}</div>
            <p className="mt-3 text-sm leading-relaxed text-ink2">{r.description}</p>
            {r.image_type_scores && <p className="mt-2 flex items-center gap-1.5 text-[11px] text-muted"><Microscope className="h-3.5 w-3.5" /> Verified dermoscopic image ({pct(r.image_type_scores.dermoscopic)})</p>}
            {r.uncertainty?.status === 'confident' && <div className="mt-1"><UncertaintyBanner u={r.uncertainty} /></div>}
            <div className="mt-3 flex flex-wrap items-center gap-2"><TreatmentButton condition={r.predicted_class} /><LibraryLink to={`/library/${LIB_SLUG[r.predicted_class]}`} /></div>
          </div>
        </div>
        <div className={`mx-6 mb-6 flex gap-3 rounded-xl p-4 ring-1 ${TONE_BOX[advice.tone]}`}>
          <AdviceIcon className="mt-0.5 h-5 w-5 flex-none" />
          <div className="text-sm"><p className="font-semibold">{advice.title}</p><p className="mt-0.5 opacity-90">{advice.text}</p></div>
        </div>
        {alts.length > 0 && (
          <div className={`mx-6 mb-6 flex gap-3 rounded-xl p-4 text-sm ring-1 ${TONE_BOX.red}`}>
            <AlertTriangle className="mt-0.5 h-5 w-5 flex-none" />
            <div><p className="font-semibold">Safety net: {alts.map(([c, p]) => `${CLASS_META[c].name} (${pct(p)})`).join(', ')} cannot be ruled out</p>
              <p className="mt-0.5 opacity-90">The model gives a high-risk class a significant probability. Please have this lesion checked by a dermatologist rather than relying on the top prediction.</p></div>
          </div>
        )}
        {(r.risk_level !== 'low' || alts.length > 0) && <div className="mx-6 mb-6"><FindCareCTA urgency={r.risk_level === 'low' ? 'medium' : r.risk_level} reason={alts.length ? `${CLASS_META[alts[0][0]].name} cannot be ruled out (${pct(alts[0][1])})` : `AI finding: ${meta.full} (${r.risk_level} risk)`} /></div>}
        {r.low_confidence && (
          <div className={`mx-6 mb-6 flex gap-2 rounded-xl p-3 text-sm ring-1 ${TONE_BOX.amber}`}>
            <Info className="h-4 w-4 flex-none translate-y-0.5" /> Low confidence — the model is uncertain between several classes. Consider a clearer image or specialist review.
          </div>
        )}
      </Card>

      <Card>
        <div className="px-5 pt-2">
          <Tabs value={tab} onChange={setTab} tabs={[['overview', 'Probabilities', ScanSearch], ['xai', 'Explainability', Brain], ['actions', 'Report & actions', ClipboardList]]} />
        </div>
        {tab === 'overview' && (
          <div className="grid gap-6 p-5 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
            <ProbChart scores={r.all_class_scores} predicted={r.predicted_class} />
            <div>
              <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-muted">Differential (top 3)</p>
              <ol className="space-y-2">
                {r.top_3_classes.map((t, i) => (
                  <li key={t.class} className="flex items-center gap-3 rounded-xl border border-line p-3">
                    <span className="flex h-6 w-6 flex-none items-center justify-center rounded-full bg-subtle text-xs font-bold text-ink2">{i + 1}</span>
                    <div className="min-w-0 flex-1"><p className="truncate text-sm font-medium text-ink">{CLASS_META[t.class].name}</p><p className="text-xs text-muted capitalize">{CLASS_META[t.class].risk} risk</p></div>
                    <span className="text-sm font-semibold tabular-nums text-ink">{pct(t.probability)}</span>
                  </li>
                ))}
              </ol>
              <p className="mt-3 text-[11px] text-muted">Processed in {(r.processing_time_ms / 1000).toFixed(1)} s · {r.model_version || 'EfficientNet'}</p>
            </div>
          </div>
        )}
        {tab === 'xai' && (
          <div className="space-y-6 p-5">
            <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
              <div>
                <p className="mb-1 flex items-center gap-2 text-sm font-semibold text-ink"><Flame className="h-4 w-4 text-orange-500" /> Grad-CAM attention</p>
                <p className="mb-3 text-xs text-muted">Where the network looked when predicting “{meta.name}”. Attention on the lesion (not background skin) indicates sound reasoning.</p>
                <HeatmapViewer image={preview || r.image_url} heatmap={r.gradcam_image_url} />
              </div>
              <div>
                <ShapPanel r={r} onUpdate={onUpdate} />
                <p className="mb-1 mt-3 flex items-center gap-2 text-sm font-semibold text-ink"><Brain className="h-4 w-4 text-accent" /> SHAP — top contributing regions</p>
                <p className="mb-3 text-xs text-muted">Share of positive evidence for the predicted class, from a 7×7 grid of expected-gradient values.</p>
                <div className="space-y-2">
                  {(r.top_regions || []).map((g, i) => (
                    <div key={i} className="flex items-center gap-3 rounded-xl border border-line p-3 text-sm">
                      <span className="flex h-6 w-6 items-center justify-center rounded-md bg-yellow-400/20 text-xs font-bold text-yellow-700 dark:text-yellow-300">{i + 1}</span>
                      <span className="flex-1 text-ink2">Region {i + 1} <span className="text-xs text-muted">({g.box[0]}–{g.box[2]} px, {g.box[1]}–{g.box[3]} px)</span></span>
                      <span className="font-semibold tabular-nums text-ink">{(g.share * 100).toFixed(1)}%</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
            {r.shap_image_url && (
              <div>
                <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">SHAP maps for the top-3 classes · red supports the class, blue opposes it</p>
                <img src={mediaUrl(r.shap_image_url)} alt="SHAP" className="w-full rounded-xl bg-white ring-1 ring-line" />
              </div>
            )}
          </div>
        )}
        {tab === 'actions' && (
          <>
          <div className="border-b border-line px-5 py-4"><p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">Share &amp; follow-up</p><ShareActions r={r} /></div>
          {r.id && <div className="border-b border-line px-5 py-4"><p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">Secure link</p><SecureShare predictionId={r.id} /></div>}
          {r.id && <div className="border-b border-line px-5 py-4"><p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">Ask a specialist</p><SpecialistConsult predictionId={r.id} predicted={r.predicted_class} /></div>}
          {r.id && <div className="border-b border-line px-5 py-4"><p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">Doctor review</p><ReviewPanel predictionId={r.id} predicted={r.predicted_class} /></div>}
          {r.id && can('assistant') && <div className="border-b border-line px-5 py-4"><p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">Summary</p><SummaryCard predictionId={r.id} /></div>}
          <div className="grid gap-3 p-5 sm:grid-cols-2 xl:grid-cols-4">
            <button onClick={save} disabled={saving || r.saved} className="group rounded-xl border border-line p-4 text-left transition hover:border-brand-300 hover:bg-subtle disabled:opacity-70">
              {saving ? <Loader2 className="h-5 w-5 animate-spin text-accent" /> : r.saved ? <BookmarkCheck className="h-5 w-5 text-emerald-500" /> : <BookmarkPlus className="h-5 w-5 text-accent" />}
              <p className="mt-3 text-sm font-semibold text-ink">{r.saved ? 'Saved to history' : 'Save to history'}</p>
              <p className="mt-0.5 text-xs text-muted">Bookmark this case for follow-up</p>
            </button>
            <Link to={`/report/${r.id}`} target="_blank" className="rounded-xl border border-line p-4 transition hover:border-brand-300 hover:bg-subtle">
              <FileText className="h-5 w-5 text-accent" />
              <p className="mt-3 text-sm font-semibold text-ink">Clinical report</p>
              <p className="mt-0.5 text-xs text-muted">Full report on screen, with review and verification</p>
            </Link>
            <PdfButton id={r.id} createdAt={r.created_at} variant="tile" />
            <Link to={`/generator?class=${r.predicted_class}`} className="rounded-xl border border-line p-4 transition hover:border-brand-300 hover:bg-subtle">
              <Sparkles className="h-5 w-5 text-violet-500" />
              <p className="mt-3 text-sm font-semibold text-ink">Generate similar images</p>
              <p className="mt-0.5 text-xs text-muted">Synthetic {meta.name.toLowerCase()} examples</p>
            </Link>
          </div>
          </>
        )}
      </Card>
      </>}
    </div>
  )
}

function AddOption({ icon: Icon, title, text, onClick }) {
  return (
    <button type="button" onClick={onClick} className="flex flex-col items-center gap-2 rounded-xl bg-subtle px-2 py-5 text-center ring-1 ring-line transition hover:bg-accent-soft hover:ring-brand-300 active:scale-[0.98]">
      <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-surface text-accent shadow-sm"><Icon className="h-5 w-5" /></span>
      <span className="text-sm font-bold text-ink">{title}</span>
      <span className="text-[11px] leading-tight text-muted">{text}</span>
    </button>
  )
}

function AskButton() {
  const { setOpen } = useAssistant()
  return <button onClick={() => setOpen(true)} className="inline-flex items-center gap-1.5 rounded-lg bg-accent-soft px-3 py-1.5 text-xs font-semibold text-accent hover:ring-1 hover:ring-accent/30"><Brain className="h-3.5 w-3.5" /> Ask the AI assistant</button>
}

function ImageTypeBar({ scores }) {
  if (!scores) return null
  const colors = { dermoscopic: '#157F46', skin_photo: '#0D9488', not_skin: '#94A3B8' }
  return (
    <div>
      <div className="flex h-2 overflow-hidden rounded-full bg-subtle">
        {Object.entries(scores).map(([k, v]) => <div key={k} style={{ width: `${v * 100}%`, background: colors[k] }} title={`${IMAGE_TYPES[k]} ${pct(v)}`} />)}
      </div>
      <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted">
        {Object.entries(scores).map(([k, v]) => <span key={k} className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full" style={{ background: colors[k] }} />{IMAGE_TYPES[k]} {pct(v)}</span>)}
      </div>
    </div>
  )
}

export function ScreeningResult({ r, preview, onForce, forcing }) {
  const rejected = r.analysis_type === 'rejected'
  const top = r.skin_conditions?.[0]
  const info = top && CONDITIONS[top.name]
  const urg = info && URGENCY[info.urgency]
  const healthy = top?.name === 'Healthy skin'
  const sure = certaintyOf(r.skin_conditions)
  const unsure = !rejected && sure === 'unsure'
  const look = useTheme()?.uiStyle
  return (
    <div className="animate-fadein space-y-5">
      {look === 'ember' && !rejected && top && (
        <ECard dark className="relative overflow-hidden !p-5 animate-pop sm:!p-6" data-testid="ember-skin-result">
          <div className="pointer-events-none absolute -right-20 -top-24 h-64 w-64 rounded-full bg-ember/25 blur-3xl" />
          <Caption dark className="relative">{IMAGE_TYPES[r.image_type]} · skin photo analysis</Caption>
          <h2 className="relative mt-1 text-[26px] font-extrabold leading-tight tracking-tight">{unsure ? 'Not sure: see a doctor' : healthy ? 'No visible skin condition' : skinLabel(top.name)}</h2>
          <p className="relative mt-1 flex items-baseline gap-2 text-white/60">
            <span className="text-[34px] font-extrabold leading-none text-white"><BigNum value={top.probability * 100} decimals={1} suffix="%" /></span>
            <span className="text-[12px] font-medium">{unsure ? 'closest match' : sure === 'sure' ? 'clear match' : 'likely'}{urg ? ` · ${urg.label}` : ''}</span>
          </p>
          <div className="relative mt-4"><DotProgress value={top.probability} n={30} dark /></div>
          {r.skin_conditions.length > 1 && (
            <div className="relative mt-5 rounded-2xl bg-white/5 p-4 ring-1 ring-white/10">
              <Caption dark className="mb-3">Closest matches</Caption>
              <BarList items={r.skin_conditions.slice(0, 3).map((c) => ({ label: skinLabel(c.name), value: Math.round(c.probability * 100), total: 100, right: `${(c.probability * 100).toFixed(1)}%` }))} />
            </div>
          )}
        </ECard>
      )}
      {!rejected && top && r.skin_conditions?.length > 1 && <ResultStories cards={[
        { key: 'matches', title: 'Other possible matches', icon: STORY_ICONS.ais, body: <ul className="space-y-2">{r.skin_conditions.slice(0, 4).map((c) => <li key={c.name} className="rounded-xl bg-subtle p-3"><div className="flex justify-between gap-2 text-[14px]"><span className="font-semibold text-ink">{skinLabel(c.name)}</span><span className="tabular-nums text-muted">{pct(c.probability, 0)}</span></div><div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-black/10 dark:bg-white/10"><i className="rs-fill block h-full rounded-full bg-accent" style={{ '--w': `${Math.round(c.probability * 100)}%` }} /></div></li>)}</ul> },
        info && { key: 'means', title: 'What it means', icon: STORY_ICONS.means, body: <p className="text-[14px] leading-relaxed text-ink2">{info.text}</p> },
        urg && { key: 'next', title: 'Next steps', icon: STORY_ICONS.next, body: <div className="space-y-3"><p className="text-[15px] font-semibold text-ink">{urg.label}</p><TreatmentButton condition={top.name} /></div> },
      ]} />}
      <Card className="overflow-hidden">
        <div className={`h-1 ${rejected ? 'bg-slate-400' : 'bg-teal-500'}`} />
        <div className="flex flex-col gap-5 p-6 sm:flex-row">
          <img src={preview || mediaUrl(r.image_url)} alt="upload" className="h-36 w-36 flex-none rounded-xl object-cover ring-1 ring-line" />
          <div className="min-w-0 flex-1">
            <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted">
              {rejected ? <Ban className="h-3.5 w-3.5" /> : <Camera className="h-3.5 w-3.5" />} {IMAGE_TYPES[r.image_type]}
            </p>
            {rejected ? (
              <>
                <h2 className="mt-1 text-xl font-bold tracking-tight text-ink">This doesn&apos;t look like a skin image</h2>
                <p className="mt-2 text-sm text-ink2">{r.message}</p>
              </>
            ) : (
              <>
                {unsure ? (
                  <>
                    <h2 className="mt-1 text-xl font-bold tracking-tight text-ink" data-testid="result-unsure">Not sure: see a doctor</h2>
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <Badge tone="amber">Low certainty</Badge>
                      <span className="text-xs text-muted">Closest matches:</span>
                      {r.skin_conditions.slice(0, 3).map((c) => <Badge key={c.name} tone="neutral" className="!whitespace-normal">{skinLabel(c.name)} · {pctRange(c.probability, c.range)}</Badge>)}
                    </div>
                    <p className="mt-3 text-sm leading-relaxed text-ink2">The photo does not clearly match one condition. Take a sharp close-up of the spot in daylight (about 10–15 cm away) and try again, or ask a doctor to look at it.</p>
                  </>
                ) : (
                  <>
                    <h2 className="mt-1 text-xl font-bold tracking-tight text-ink">{healthy ? 'No visible skin condition detected' : skinLabel(top.name)}</h2>
                    {!healthy && skinLabel(top.name) !== top.name && <p className="mt-0.5 text-xs text-muted">Group: {top.name}</p>}
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <Badge tone="accent">{pctRange(top.probability, top.range)} likely</Badge>
                      {sure === 'sure' && <Badge tone="green">Clear match</Badge>}
                      {urg && <Badge tone={urg.tone}>{urg.label}</Badge>}
                    </div>
                    <p className="mt-3 text-sm leading-relaxed text-ink2">{info?.text}</p>
                  </>
                )}
                {r.malignancy_risk?.flag && (
                  <div role="alert" className={`mt-3 flex gap-2 rounded-xl p-3 text-sm ring-1 ${TONE_BOX.red}`}>
                    <AlertTriangle className="mt-0.5 h-4 w-4 flex-none" />
                    <span><b>Possible skin cancer: please see a dermatologist.</b> A separate malignancy check (evaluated on skin types I–VI)
                      rates this photo {pct(r.malignancy_risk.probability)} likely to be malignant.</span>
                  </div>
                )}
              </>
            )}
            <div className="mt-4"><ImageTypeBar scores={r.image_type_scores} /></div>
            {!rejected && <div className="mt-4 flex flex-wrap items-center gap-2"><TreatmentButton condition={top.name} />{r.id && <PdfButton id={r.id} createdAt={r.created_at} skin className="!rounded-full" />}<ListenButton text={summaryText(r)} /><AskButton /><LibraryLink to={`/library/${encodeURIComponent(top.name)}`} /><ShareActions r={r} /></div>}
          </div>
        </div>
        {!rejected && (
          <div className={`mx-6 mb-6 flex gap-3 rounded-xl p-4 text-sm ring-1 ${TONE_BOX[urg?.tone || 'green']}`}>
            <Info className="mt-0.5 h-4 w-4 flex-none" />
            <p>{r.message} For a lesion or mole, a <b>dermoscopic</b> image gives a more specific 7-class analysis with Grad-CAM and SHAP explanations.</p>
          </div>
        )}
      </Card>

      {!rejected && r.location && (
        <Card>
          <CardHeader icon={Crosshair} title="Where on the photo" subtitle={unsure ? 'The pointer marks the area that looks most different from the surrounding skin' : `The pointer marks where ${skinLabel(top.name).split(/[,(]/)[0].trim().toLowerCase()} shows most clearly`} />
          <div className="p-5"><LocationView src={preview || mediaUrl(r.image_url)} loc={r.location} /></div>
        </Card>
      )}

      {!rejected && <SimilarCases r={r} kind="clinical" />}
      {!rejected && info && info.urgency !== 'low' && !unsure && <FindCareCTA urgency={info.urgency} reason={`Possible ${skinLabel(top.name)}`} />}
      {!rejected && (
        <Card>
          <CardHeader icon={Stethoscope} title="Possible skin conditions" subtitle="Top 5 of 24 categories · CLIP ViT-B/32 + classifier trained on DermNet and healthy-skin photos" />
          <div className="space-y-2 p-5">
            {r.skin_conditions.map((c, i) => {
              const ci = CONDITIONS[c.name]
              return (
                <div key={c.name} className="rounded-xl border border-line p-3">
                  <div className="flex items-center gap-3">
                    <span className="flex h-6 w-6 flex-none items-center justify-center rounded-full bg-subtle text-xs font-bold text-ink2">{i + 1}</span>
                    <span className="min-w-0 flex-1 truncate text-sm font-medium text-ink" title={c.name}>{skinLabel(c.name)}</span>
                    <span className="text-sm font-semibold tabular-nums text-ink" title={c.range ? 'Range where the AI\'s models agree' : undefined}>{pctRange(c.probability, c.range)}</span>
                  </div>
                  <div className="ml-9 mt-2 h-1.5 overflow-hidden rounded-full bg-subtle"><div className="h-full rounded-full bg-teal-500" style={{ width: `${c.probability * 100}%` }} /></div>
                  {i === 0 || !ci ? null : <p className="ml-9 mt-1.5 text-xs text-muted">{ci.text}</p>}
                </div>
              )
            })}
          </div>
        </Card>
      )}

      {onForce && (
        <Card className="flex flex-wrap items-center justify-between gap-3 p-5">
          <div className="text-sm"><p className="flex items-center gap-1.5 font-semibold text-ink"><Microscope className="h-4 w-4 text-accent" /> Deep analysis of one spot</p><p className="text-muted">Close-up of a single mole or spot? Run the dermoscopic lesion AI on it too: 7 lesion types (melanoma, BCC, moles...) with a heat map and spot boxes. Administrators are told when the photo-type check is overridden.</p></div>
          <Button variant="secondary" onClick={onForce} disabled={forcing}>{forcing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Microscope className="h-4 w-4" />} Run deep analysis</Button>
        </Card>
      )}
    </div>
  )
}

export const SKIN_TONES = [[1, 'I', '#F6E3D4'], [2, 'II', '#EBCBB1'], [3, 'III', '#D6A882'], [4, 'IV', '#B07A52'], [5, 'V', '#7C4E31'], [6, 'VI', '#4A2C1C']]
const EMPTY_META = { patient_ref: '', patient_age: '', patient_sex: '', lesion_site: '', skin_type: '', notes: '' }

export default function Predict() {
  const [file, setFile] = useState(null)
  const [preview, setPreview] = useState(null)
  const [reject, setReject] = useState('')
  const [quality, setQuality] = useState(null)
  const [photoCheck, setPhotoCheck] = useState(null) // server check: light, sharpness, glare, spot position
  const [override, setOverride] = useState(false)
  const [meta, setMeta] = useState(EMPTY_META)
  const { result, loading, progress, error, predict, save, reset, setResult } = usePrediction()
  const gated = !!file && !loading && !override && photoCheck && !photoCheck.loading && photoCheck.ok === false
  // a finished analysis (upload, camera or shared photo) opens on the Results page (menu: Results)
  const goResults = useRef(null)
  // the clinic computer cannot be reached: the photo waits for it, and this phone's own AI gives an answer now
  const [offline, setOffline] = useState(null)
  const toast = useToast()
  const { setContext } = useAssistant()
  const location = useLocation()
  useEffect(() => { setContext(result) }, [result, setContext])

  // free the photo's memory when it is replaced, but not while the Results page still shows it
  useEffect(() => () => { if (preview && getLast().preview !== preview) URL.revokeObjectURL(preview) }, [preview])

  const [helper, setHelper] = useState(false)   // 9.11 live photo helper
  const onDrop = useCallback(async (accepted, rejected) => {
    setReject('')
    if (rejected.length) {
      const code = rejected[0].errors[0]?.code
      return setReject(code === 'file-too-large' ? 'This file is too large (over 40 MB).' : 'Please choose a JPG or PNG photo.')
    }
    const picked = accepted[0]
    if (!picked) return
    reset()
    const f = await shrinkImage(picked)
    setFile(f)
    setPreview(URL.createObjectURL(f))
    setQuality(null)
    assessImage(f).then(setQuality).catch(() => setQuality(null))
    setPhotoCheck({ loading: true })
    setOverride(false)
    // the check never holds up an analysis for long: after 8 s (slow network) it steps aside
    const slow = setTimeout(() => setPhotoCheck((c) => (c?.loading ? null : c)), 8000)
    predictApi.check(f).then(setPhotoCheck).catch(() => setPhotoCheck(null)).finally(() => clearTimeout(slow))
  }, [reset])
  const cameraInput = useRef(null)
  const [guide, setGuide] = useState(false)
  const nav = useNavigate()
  goResults.current = () => { setLast({ result, preview, file, meta }); nav('/results') }
  useEffect(() => { if (result && !loading) goResults.current() }, [result, loading])

  const { getRootProps, getInputProps, isDragActive, open: browse } = useDropzone({
    onDrop, multiple: false, maxSize: MAX, accept: { 'image/jpeg': ['.jpg', '.jpeg'], 'image/png': ['.png'] }, disabled: loading, noClick: true,
  })

  // a frame captured on the Live Camera page arrives here and is analysed straight away
  useEffect(() => {
    const f = location.state?.file
    if (!f) return
    window.history.replaceState({}, '')
    onDrop([f], [])
    setTimeout(() => predict(f, {}).then((r) => (r?.queued ? toast.info('Saved for later', 'It will be analysed when you are back online.') : r && toast.success(f.name.startsWith('shared_') ? 'Shared photo analysed' : 'Camera capture analysed'))), 50)
  }, [location.state]) // eslint-disable-line react-hooks/exhaustive-deps

  const clear = () => { setFile(null); setPreview(null); setQuality(null); setPhotoCheck(null); setMeta(EMPTY_META); setOffline(null); reset() }
  const retake = () => { clear(); if (TOUCH) setTimeout(() => (cameraSupported() ? setHelper(true) : cameraInput.current?.click()), 50); else setTimeout(() => browse(), 50) }
  const run = async (force = false) => {
    const r = await predict(file, { ...meta, quality_score: quality?.score, force_dermoscopic: force || undefined })
    if (!r) return
    if (r.queued) {
      toast.info('Checked on this phone', 'The clinic computer is not reachable. The full analysis runs by itself when it is back.')
      setOffline({ busy: true })
      quickCheck(file).then((q) => setOffline(q)).catch(() => setOffline(null))
      return
    }
    if (r.analysis_type === 'rejected') toast.info('Not a skin image', 'Please upload a photo of the skin area')
    else if (r.analysis_type === 'clinical') toast.success('Clinical photo analysed', r.skin_conditions[0].name)
    else { toast.success('Analysis complete', `${CLASS_META[r.predicted_class].name} · ${pct(r.confidence)}`); notify('Analysis complete', `${CLASS_META[r.predicted_class].name} · ${pct(r.confidence)}`) }
  }
  const set = (k) => (e) => setMeta({ ...meta, [k]: e.target.value })
  const [params, setParams] = useSearchParams()
  const { can } = useAuth()
  const mode = params.get('mode') === 'live' && can('live_camera') ? 'live' : 'photo'
  // a frame captured in live mode: back to the photo view and analyse it straight away
  const fromCamera = (f) => {
    setParams({})
    onDrop([f], [])
    setTimeout(() => predict(f, { ...meta }).then((r) => (r?.queued ? toast.info('Saved for later', 'It will be analysed when you are back online.') : r && toast.success('Camera capture analysed'))), 50)
  }

  return (
    <div className="animate-fadein">
      <div className={mode === 'live' ? 'hidden sm:block' : ''}>
      <PageHeader eyebrow="Clinical" title="New analysis" subtitle="Add a photo of the skin, or use the live camera, and get an explained result in seconds.">
        {can('live_camera') && <Segmented size="md" value={mode} onChange={(v) => setParams(v === 'live' ? { mode: 'live' } : {})} options={[['photo', 'Photo'], ['live', 'Live camera']]} />}
        {mode === 'photo' && <Link to="/batch"><Button variant="secondary">Analyze many images</Button></Link>}
      </PageHeader>
      </div>
      {mode === 'live' ? (
        <Suspense fallback={<Skeleton className="h-96" />}><LiveCamera embedded onCapture={fromCamera} /></Suspense>
      ) : (
      <div className="grid gap-6 lg:grid-cols-[minmax(0,370px)_minmax(0,1fr)]">
        {/* left: fixed to the window on computers; the photo and details scroll inside, Analyse stays visible */}
        <div className="space-y-4 lg:sticky lg:top-0 lg:flex lg:max-h-[calc(100dvh-330px)] lg:flex-col lg:space-y-0 lg:self-start">
          <div className="space-y-4 lg:-mr-2 lg:min-h-0 lg:flex-1 lg:overflow-y-auto lg:overscroll-contain lg:pb-1 lg:pr-2">
          <Card className="p-5">
            <p className="mb-3 flex items-center gap-2 text-sm font-semibold text-ink"><span className="flex h-5 w-5 items-center justify-center rounded-full bg-brand-600 text-[11px] text-white">1</span> Add a photo</p>
            {helper && <PhotoHelper onClose={() => setHelper(false)} onPhoto={(f) => { setHelper(false); onDrop([f], []) }} onFallback={() => { setHelper(false); setTimeout(() => cameraInput.current?.click(), 50) }} />}
            <input ref={cameraInput} type="file" accept="image/*" capture="environment" className="hidden" data-testid="camera-input"
              onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onDrop([f], []) }} />
            {!preview ? (
              <div {...getRootProps()} className={`rounded-2xl border-2 border-dashed p-3 transition-all ${isDragActive ? 'scale-[1.01] border-brand-500 bg-accent-soft' : 'border-line'}`}>
                <input {...getInputProps()} />
                <div className={`grid gap-2 ${TOUCH ? 'grid-cols-3' : 'grid-cols-2'}`}>
                  <AddOption icon={UploadCloud} title="Upload" text={TOUCH ? 'From gallery' : 'JPG or PNG'} onClick={browse} />
                  {TOUCH && <AddOption icon={Camera} title="Take photo" text="With photo helper" onClick={() => (!guideSeen() && can('photo_guide') ? setGuide(true) : cameraSupported() ? setHelper(true) : cameraInput.current?.click())} />}
                  <AddOption icon={Video} title="Live camera" text="Real-time check" onClick={() => nav('/live')} />
                </div>
                <p className="mt-3 text-center text-xs text-muted">{isDragActive ? 'Drop the image here' : 'or drag a photo here'}</p>
                <div className="mt-3"><PhotoTips compact /></div>
                {(can('scalp_check') || can('wound_check')) && (
                  <div className="mt-3 flex flex-wrap justify-center gap-2" onClick={(e) => e.stopPropagation()} data-testid="other-checks">
                    {can('scalp_check') && <Link to="/checks?tab=scalp" className="pill-btn !h-9 text-xs"><Scissors className="h-3.5 w-3.5" /> Hair & scalp</Link>}
                    {can('wound_check') && <Link to="/checks?tab=wound" className="pill-btn !h-9 text-xs"><Bandage className="h-3.5 w-3.5" /> Wound or burn</Link>}
                  </div>
                )}
              </div>
            ) : (
              <div>
                <div className="relative">
                  <img src={preview} alt="preview" className="mx-auto aspect-square max-h-[38vh] w-full rounded-xl object-cover ring-1 ring-line lg:max-h-[34vh] lg:w-auto" />
                  {!loading && <button onClick={clear} className="absolute right-2 top-2 rounded-lg bg-surface/90 p-1.5 text-ink2 shadow hover:text-red-600" aria-label="Remove image"><Trash2 className="h-4 w-4" /></button>}
                </div>
                <p className="mt-2 flex items-center gap-1.5 truncate text-xs text-muted"><FileImage className="h-3.5 w-3.5" />{file?.name} · {(file?.size / 1024).toFixed(0)} KB</p>
                <PhotoCheck c={photoCheck} onRetake={retake} />
                <QualityPanel q={quality} />
              </div>
            )}
            {reject && <p className="mt-3 text-sm text-red-600">{reject}</p>}
            <PhotoGuide open={guide} onClose={() => { setGuide(false); setTimeout(() => (cameraSupported() ? setHelper(true) : cameraInput.current?.click()), 150) }} />
          </Card>

          <Card className="p-0">
            <details className="group" open={Object.values(meta).some(Boolean) || undefined}>
            <summary className="flex cursor-pointer list-none items-center gap-2 p-5 text-sm font-semibold text-ink [&::-webkit-details-marker]:hidden"><span className="flex h-5 w-5 items-center justify-center rounded-full bg-brand-600 text-[11px] text-white">2</span> Patient details <span className="text-xs font-normal text-muted">(optional)</span><ChevronDown className="ml-auto h-4 w-4 text-muted transition group-open:rotate-180" /></summary>
            <div className="grid grid-cols-2 gap-3 px-5 pb-5">
              <label className="col-span-2"><span className="label">Patient ID / reference</span><input className="input" value={meta.patient_ref} onChange={set('patient_ref')} placeholder="e.g. MRN-10423" maxLength={64} /></label>
              <label><span className="label">Age</span><input className="input" type="number" min={0} max={120} value={meta.patient_age} onChange={set('patient_age')} placeholder="years" /></label>
              <label><span className="label">Sex</span>
                <select className="input" value={meta.patient_sex} onChange={set('patient_sex')}><option value="">—</option><option value="female">Female</option><option value="male">Male</option><option value="other">Other</option></select>
              </label>
              <div className="col-span-2"><span className="label">Skin type (Fitzpatrick)</span>
                <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Skin type">
                  <button type="button" role="radio" aria-checked={!meta.skin_type} onClick={() => setMeta((m) => ({ ...m, skin_type: '' }))}
                    className={`rounded-full px-3 py-1.5 text-xs font-semibold ring-1 ${!meta.skin_type ? 'bg-accent-soft text-accent ring-brand-500' : 'text-ink2 ring-line'}`}>Estimate from photo</button>
                  {SKIN_TONES.map(([v, l, c]) => (
                    <button type="button" key={v} role="radio" aria-checked={String(meta.skin_type) === String(v)} aria-label={`Type ${l}`} title={`Type ${l}`} onClick={() => setMeta((m) => ({ ...m, skin_type: v }))}
                      className={`flex h-8 w-8 items-center justify-center rounded-full text-[10px] font-bold ring-2 ${String(meta.skin_type) === String(v) ? 'ring-brand-600' : 'ring-transparent'}`} style={{ background: c, color: v > 4 ? '#fff' : '#2a1a10' }}>{l}</button>
                  ))}
                </div>
              </div>
              <div className="col-span-2"><span className="label">Body site</span>
                <BodySitePicker value={meta.lesion_site} onChange={(v) => setMeta((m) => ({ ...m, lesion_site: v }))} />
                <select className="input mt-2 capitalize" aria-label="Body site (list)" value={meta.lesion_site} onChange={set('lesion_site')}><option value="">or choose from the list…</option>{SITES.map((s) => <option key={s} value={s}>{s}</option>)}</select>
              </div>
              <label className="col-span-2"><span className="label">Clinical notes</span><textarea className="input" rows={2} value={meta.notes} onChange={set('notes')} placeholder="History, changes noticed, follow-up plan…" /></label>
            </div>
            </details>
          </Card>
          </div>

          <div className="space-y-2 lg:flex-none lg:pt-3">
          {/* 9.13: a blurry, dark or non-skin photo is retaken before any result (a clinician can still go on) */}
          {gated ? (
            <div className="space-y-1.5" data-testid="quality-gate">
              <Button size="lg" className="w-full shadow-glow" onClick={retake}><Camera className="h-4 w-4" /> Retake photo</Button>
              <button type="button" onClick={() => { setOverride(true); run() }} className="w-full py-1.5 text-center text-xs font-semibold text-muted underline-offset-2 hover:text-ink hover:underline" data-testid="analyze-anyway">Analyze this photo anyway (less reliable)</button>
            </div>
          ) : (
          <Button size="lg" className="w-full shadow-glow" disabled={!file || loading || photoCheck?.loading} onClick={() => run()}>
            {loading || photoCheck?.loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <ScanSearch className="h-4 w-4" />} {loading ? 'Analyzing…' : photoCheck?.loading ? 'Checking the photo…' : 'Analyze image'}
          </Button>
          )}
          {result && !loading && <Button variant="secondary" className="w-full" onClick={() => nav('/results')}><ScanSearch className="h-4 w-4" /> Open results</Button>}
          {result && !loading && <Button variant="ghost" className="w-full" onClick={clear}><RotateCcw className="h-4 w-4" /> Start a new analysis</Button>}
          </div>
        </div>

        <div className="min-w-0">
          {loading && <LoadingPanel progress={progress} />}
          {error && !loading && <ErrorAlert title="Analysis failed" message={error} onRetry={() => run()} />}

          {!loading && !result && offline && (
            <Card className="p-6">
              <p className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-amber-700 dark:text-amber-300"><WifiOff className="h-4 w-4" /> Checked on this phone (offline)</p>
              {offline.busy ? <p className="mt-4 flex items-center gap-2 text-sm text-muted"><Loader2 className="h-4 w-4 animate-spin" /> Running the AI on this phone…</p> : offline.kind === 'not_skin' ? (
                <p className="mt-3 text-[15px] text-ink2">This does not look like skin. Take a close-up of the skin area, in good light.</p>
              ) : offline.kind === 'skin' ? (
                <>
                  <h2 className="mt-3 text-2xl font-extrabold text-ink">{offline.conditions[0].name}</h2>
                  <p className="text-sm text-muted">{Math.round(offline.conditions[0].probability * 100)}% · everyday skin photo · AI on this phone · {offline.ms} ms</p>
                  <ul className="mt-4 space-y-2">
                    {offline.conditions.slice(0, 3).map((c) => (
                      <li key={c.name} className="flex items-center gap-2 text-sm"><span className="w-44 truncate text-ink2">{c.name}</span><span className="h-2 flex-1 overflow-hidden rounded-full bg-subtle"><span className="block h-full rounded-full bg-accent" style={{ width: `${Math.round(c.probability * 100)}%` }} /></span><span className="w-10 text-right tabular-nums text-muted">{Math.round(c.probability * 100)}%</span></li>
                    ))}
                  </ul>
                  <p className="mt-4 rounded-2xl bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-200">A quick first look while the clinic computer is not reachable. Your photo is saved on this phone and gets the full analysis (pointer, report) automatically when the connection is back. Not a diagnosis.</p>
                </>
              ) : (
                <>
                  <h2 className="mt-3 text-2xl font-extrabold text-ink">{CLASS_META[offline.top]?.name}</h2>
                  <p className="text-sm text-muted">{Math.round(offline.confidence * 100)}% · {offline.models === 2 ? '2 AI models on this phone' : 'AI model on this phone'} · {offline.ms} ms</p>
                  <ul className="mt-4 space-y-2">
                    {Object.entries(offline.scores).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([c, p]) => (
                      <li key={c} className="flex items-center gap-2 text-sm"><span className="w-44 truncate text-ink2">{CLASS_META[c]?.name}</span><span className="h-2 flex-1 overflow-hidden rounded-full bg-subtle"><span className="block h-full rounded-full bg-accent" style={{ width: `${Math.round(p * 100)}%` }} /></span><span className="w-10 text-right tabular-nums text-muted">{Math.round(p * 100)}%</span></li>
                    ))}
                  </ul>
                  <p className="mt-4 rounded-2xl bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-200">A quick first look while the clinic computer is not reachable. Your photo is saved on this phone and gets the full analysis (all AI models, heat map, report) automatically when the connection is back. Not a diagnosis.</p>
                </>
              )}
            </Card>
          )}
          {!loading && result && (
            <Card className="flex min-h-[320px] flex-col items-center justify-center p-10 text-center">
              <p className="text-lg font-semibold text-ink">Your results are ready</p>
              <Button className="mt-4" onClick={() => nav('/results')}><ScanSearch className="h-4 w-4" /> Open results</Button>
            </Card>
          )}
          {!loading && !result && !error && !offline && (
            <Card className="flex h-full min-h-[520px] flex-col items-center justify-center p-10 text-center lg:min-h-[calc(100dvh-330px)]">
              <div className="relative mb-5">
                <div className="absolute inset-0 animate-ping rounded-3xl bg-brand-400/20" />
                <div className="relative flex h-16 w-16 items-center justify-center rounded-3xl bg-gradient-to-br from-brand-500 to-brand-700 text-white shadow-glow"><ImagePlus className="h-8 w-8" /></div>
              </div>
              <p className="text-lg font-semibold text-ink">Your results will appear here</p>
              <p className="mt-1 max-w-md text-sm text-muted">Each photo is checked first. Close-up mole pictures get the 7-type lesion analysis with heat maps; everyday skin photos get a 24-condition skin check.</p>
              <div className="mt-8 grid w-full max-w-lg grid-cols-3 gap-3 text-left">
                {[['1', 'Add a photo', 'Upload, camera or live'], ['2', 'Analyse', 'Checked from 4 angles'], ['3', 'Understand', 'Heat map and advice']].map(([n, t, d]) => (
                  <div key={n} className="rounded-xl border border-line p-3"><p className="text-xs font-bold text-accent">STEP {n}</p><p className="mt-1 text-sm font-semibold text-ink">{t}</p><p className="text-xs text-muted">{d}</p></div>
                ))}
              </div>
            </Card>
          )}
        </div>
      </div>
      )}
    </div>
  )
}
