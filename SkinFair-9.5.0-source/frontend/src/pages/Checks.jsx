import { useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  Bandage, Camera, ChevronDown, CircleDot, Cpu, Flame, HeartPulse, Loader2, Minus, Pill, Printer, Ruler,
  ScanSearch, Scissors, Server, Sparkles, Stethoscope, Sun, Trash2, TrendingDown, TrendingUp, UploadCloud, X, ZapOff,
} from 'lucide-react'
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Badge, Button, Card, CardHeader, ErrorAlert, PageHeader, Segmented } from '../components/ui'
import { BarList } from '../components/EmberKit'
import ExtraModels from '../components/ExtraModels'
import { useAuth } from '../context/AuthContext'
import { useToast } from '../context/ToastContext'
import useChartTheme from '../hooks/useChartTheme'
import { apiBase, checksApi, errorMessage, mediaUrl } from '../utils/api'
import { deviceAvailable, deviceScalp, deviceWound, getEngine, unreachable } from '../utils/deviceChecks'
import { shrinkImage } from '../utils/imageQuality'
import { enqueue } from '../utils/offlineQueue'
import { fmtDate, fmtDay } from '../utils/classes'

const pctTxt = (p) => `${(p * 100).toFixed(p < 0.1 ? 1 : 0)}%`
const TOUCH = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches

const TIPS = {
  scalp: [[Sun, 'Daylight'], [Scissors, 'Part the hair'], [Ruler, '15–20 cm away'], [CircleDot, 'Area in the middle'], [ZapOff, 'No flash']],
  wound: [[Sun, 'Daylight'], [ScanSearch, 'Straight on'], [CircleDot, 'Fill the frame'], [Ruler, 'Scale beside it'], [ZapOff, 'No flash']],
}
const COPY = {
  scalp: { title: 'Hair & scalp', action: 'Check the scalp', busy: 'Looking at the scalp…', empty: 'Part the hair and photograph the scalp in good light, about 15–20 cm away.',
    steps: [['1', 'Add a photo', 'Upload or camera'], ['2', 'Check', 'Condition and areas'], ['3', 'Care', 'Treatment options']] },
  wound: { title: 'Wound & burn', action: 'Check the wound', busy: 'Measuring the wound…', empty: 'Photograph the wound straight on, filling most of the frame. Put the scale sticker or a ruler beside it for cm².',
    steps: [['1', 'Add a photo', 'Upload or camera'], ['2', 'Measure', 'Type, size, tissue'], ['3', 'Follow', 'Healing and care']] },
}

/** Animated picture: hair swaying over a scalp under a magnifier, or a plaster being measured. */
export function CheckArt({ kind, className = 'h-36 w-36' }) {
  if (kind === 'scalp') {
    return (
      <svg viewBox="0 0 160 160" className={className} aria-hidden="true" data-testid="checks-art">
        <circle cx="80" cy="80" r="70" className="fill-accent-soft" />
        <g className="chk-float">
          <ellipse cx="80" cy="96" rx="44" ry="40" fill="#f3c9a6" />
          <path d="M36 92c0-30 20-50 44-50s44 20 44 50c-8-10-18-16-26-17l-6 12-12-14-12 14-6-12c-8 1-18 7-26 17z" fill="#3b2a20" />
          {[48, 58, 68, 92, 102, 112].map((x, i) => (
            <path key={x} d={`M${x} 60 q${i % 2 ? 4 : -4} -14 ${i % 2 ? 2 : -2} -26`} stroke="#3b2a20" strokeWidth="3" fill="none" strokeLinecap="round" className="chk-sway" style={{ animationDelay: `${i * 0.25}s` }} />
          ))}
          <ellipse cx="80" cy="72" rx="12" ry="8" fill="#f3c9a6" />
          {[[74, 70], [84, 74], [79, 66]].map(([x, y], i) => <circle key={i} cx={x} cy={y} r="1.8" fill="#fff" className="chk-flake" style={{ animationDelay: `${i * 0.8}s` }} />)}
        </g>
        <g className="chk-float" style={{ animationDelay: '.6s' }}>
          <circle cx="112" cy="58" r="17" fill="none" stroke="currentColor" strokeWidth="5" className="text-accent" />
          <circle cx="112" cy="58" r="17" fill="none" stroke="currentColor" strokeWidth="2" className="chk-pulse text-accent" />
          <path d="M124 71l14 14" stroke="currentColor" strokeWidth="7" strokeLinecap="round" className="text-accent" />
        </g>
      </svg>
    )
  }
  return (
    <svg viewBox="0 0 160 160" className={className} aria-hidden="true" data-testid="checks-art">
      <circle cx="80" cy="80" r="70" className="fill-accent-soft" />
      <g className="chk-float">
        <g transform="rotate(-30 80 80)">
          <rect x="30" y="62" width="100" height="36" rx="18" fill="#f2c39b" />
          <rect x="62" y="62" width="36" height="36" fill="#e8a77d" />
          {[68, 76, 84, 92].map((x) => [70, 80, 90].map((y) => <circle key={`${x}-${y}`} cx={x} cy={y} r="1.6" fill="#c97c52" />))}
        </g>
        <circle cx="80" cy="80" r="26" fill="none" stroke="#ef4444" strokeWidth="2" className="chk-pulse" />
      </g>
      <rect x="26" y="122" width="108" height="14" rx="3" fill="#fde68a" />
      {Array.from({ length: 11 }).map((_, i) => <line key={i} x1={30 + i * 10} y1="122" x2={30 + i * 10} y2={i % 5 ? 127 : 131} stroke="#92400e" strokeWidth="1.5" />)}
      <path d="M30 116 H130" stroke="currentColor" strokeWidth="3" strokeLinecap="round" className="chk-dash text-accent" />
    </svg>
  )
}

function AddOption({ icon: Icon, title, text, onClick, testid }) {
  return (
    <button type="button" onClick={onClick} data-testid={testid} className="flex flex-col items-center gap-2 rounded-xl bg-subtle px-2 py-5 text-center ring-1 ring-line transition hover:bg-accent-soft hover:ring-brand-300 active:scale-[0.98]">
      <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-surface text-accent shadow-sm"><Icon className="h-5 w-5" /></span>
      <span className="text-sm font-bold text-ink">{title}</span>
      <span className="text-[11px] leading-tight text-muted">{text}</span>
    </button>
  )
}

function Tips({ kind }) {
  return (
    <ul className="grid grid-cols-5 gap-2" data-testid="checks-tips" aria-label="Photo tips">
      {TIPS[kind].map(([Icon, t]) => (
        <li key={t} className="flex flex-col items-center gap-2 rounded-xl bg-subtle px-1 py-2 text-center">
          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-accent-soft text-accent"><Icon className="h-4 w-4" /></span>
          <span className="text-[11px] font-bold leading-tight text-ink">{t}</span>
        </li>
      ))}
    </ul>
  )
}

const stickerUrl = () => `${(apiBase() || '').replace(/\/$/, '')}/api/checks/scale-sticker.svg`

/** Step 1 of both checks: the same "Add a photo" card as New analysis. */
function AddPhoto({ kind, preview, file, onFile, onClear, busy }) {
  const cam = useRef(null)
  const lib = useRef(null)
  const [over, setOver] = useState(false)
  const pick = (e) => { const f = e.target.files?.[0]; if (f) onFile(f); e.target.value = '' }
  const drop = (e) => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files?.[0]; if (f && /image\/(jpe?g|png)/.test(f.type)) onFile(f) }
  return (
    <Card className="p-5">
      <p className="mb-3 flex items-center gap-2 text-sm font-semibold text-ink"><span className="flex h-5 w-5 items-center justify-center rounded-full bg-brand-600 text-[11px] text-white">1</span> Add a photo</p>
      <input ref={cam} type="file" accept="image/*" capture="environment" className="hidden" onChange={pick} data-testid="checks-camera" />
      <input ref={lib} type="file" accept="image/jpeg,image/png" className="hidden" onChange={pick} data-testid="checks-file" />
      {!preview ? (
        <div onDragOver={(e) => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)} onDrop={drop}
          className={`rounded-2xl border-2 border-dashed p-3 transition-all ${over ? 'scale-[1.01] border-brand-500 bg-accent-soft' : 'border-line'}`} data-testid="checks-drop">
          <div className="grid grid-cols-3 gap-2">
            <AddOption icon={UploadCloud} title="Upload" text={TOUCH ? 'From gallery' : 'JPG or PNG'} onClick={() => lib.current?.click()} testid="checks-upload" />
            <AddOption icon={Camera} title="Take photo" text="Phone camera" onClick={() => cam.current?.click()} testid="checks-take" />
            {kind === 'wound'
              ? <AddOption icon={Printer} title="Scale sticker" text="Print for cm²" onClick={() => window.open(stickerUrl(), '_blank', 'noopener')} testid="checks-sticker" />
              : <AddOption icon={Sparkles} title="How to" text="Part, light, 15 cm" onClick={() => document.getElementById('checks-howto')?.scrollIntoView({ behavior: 'smooth' })} testid="checks-guide" />}
          </div>
          <p className="mt-3 text-center text-xs text-muted">{over ? 'Drop the photo here' : 'or drag a photo here'}</p>
          <div className="mt-3"><Tips kind={kind} /></div>
        </div>
      ) : (
        <div className="chk-in">
          <div className="relative">
            <img src={preview} alt="Your photo" className="mx-auto aspect-square max-h-[38vh] w-full rounded-xl object-cover ring-1 ring-line lg:max-h-[34vh] lg:w-auto" />
            {busy && (
              <div className="pointer-events-none absolute inset-0 overflow-hidden rounded-xl" data-testid="checks-scanning">
                <div className="chk-scan absolute inset-x-0 top-0 h-1/4 bg-gradient-to-b from-transparent via-brand-500/40 to-brand-500/0" />
                <div className="chk-scan absolute inset-x-0 top-0 h-0.5 bg-brand-500 shadow-[0_0_12px_2px] shadow-brand-500/70" />
              </div>
            )}
            {!busy && <button type="button" onClick={onClear} className="absolute right-2 top-2 rounded-lg bg-surface/90 p-1.5 text-ink2 shadow hover:text-red-600" aria-label="Remove photo"><Trash2 className="h-4 w-4" /></button>}
          </div>
          <p className="mt-2 truncate text-xs text-muted">{file?.name} · {((file?.size || 0) / 1024).toFixed(0)} KB</p>
        </div>
      )}
    </Card>
  )
}

/** Tap two points on the photo (both ends of a ruler's 1 cm, or across a coin) and give the real distance. */
function ScalePicker({ src, points, setPoints }) {
  const tap = (e) => {
    const r = e.currentTarget.getBoundingClientRect()
    const p = [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height]
    setPoints((old) => (old.length >= 2 ? [p] : [...old, p]))
  }
  return (
    <div className="relative w-full cursor-crosshair overflow-hidden rounded-2xl ring-1 ring-line" onClick={tap} data-testid="scale-picker">
      <img src={src} alt="Tap two points of a known distance" className="block w-full select-none" draggable={false} />
      <svg viewBox="0 0 1 1" preserveAspectRatio="none" className="pointer-events-none absolute inset-0 h-full w-full">
        {points.length === 2 && <line x1={points[0][0]} y1={points[0][1]} x2={points[1][0]} y2={points[1][1]} stroke="#f59e0b" strokeWidth="0.006" />}
      </svg>
      {points.map(([x, y], i) => <span key={i} className="pointer-events-none absolute h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-amber-400 ring-2 ring-white" style={{ left: `${x * 100}%`, top: `${y * 100}%` }} />)}
    </div>
  )
}

const CARE_GROUPS = [['self_care', 'At home', HeartPulse], ['pharmacy', 'Pharmacy', Pill], ['doctor', 'A doctor may offer', Stethoscope], ['see_doctor_if', 'See a doctor if', Flame]]

/** Treatment options: self-care, from the pharmacy, what a doctor may give, and when to see one. */
export function CareCard({ care, notes = [], title = 'Treatment options' }) {
  const have = care ? CARE_GROUPS.filter(([k]) => care[k]?.length) : []
  const [tab, setTab] = useState(have[0]?.[0])
  useEffect(() => { setTab(have[0]?.[0]) }, [care]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!care && !notes.length) return null
  return (
    <div className="chk-in rounded-2xl bg-subtle p-4" data-testid="care-card">
      <p className="mb-2 flex items-center gap-2 text-sm font-bold text-ink"><Pill className="h-4 w-4 text-accent" /> {title}</p>
      {care?.about && <p className="mb-3 text-sm text-ink2">{care.about}</p>}
      {notes.map((n) => <p key={n} className="mb-2 rounded-xl bg-amber-50 p-2.5 text-sm font-semibold text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">{n}</p>)}
      {have.length > 0 && (
        <>
          <div className="mb-3 flex flex-wrap gap-1.5" role="tablist">
            {have.map(([k, label, Icon]) => (
              <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)} data-testid={`care-tab-${k}`}
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-bold transition ${tab === k ? 'bg-brand-600 text-white shadow' : 'bg-surface text-ink2 ring-1 ring-line hover:text-ink'}`}>
                <Icon className="h-3.5 w-3.5" /> {label}
              </button>
            ))}
          </div>
          <ul key={tab} className="chk-in space-y-1.5 text-sm text-ink2">
            {(care[tab] || []).map((t) => <li key={t} className="flex gap-2"><span className={`mt-1.5 h-1.5 w-1.5 flex-none rounded-full ${tab === 'see_doctor_if' ? 'bg-red-500' : 'bg-brand-500'}`} />{t}</li>)}
          </ul>
        </>
      )}
      {care?.note && <p className="mt-3 text-[11px] text-muted">{care.note}</p>}
    </div>
  )
}

const Range = ({ c }) => (c.range ? <span className="text-[11px] text-muted"> ({Math.round(c.range[0] * 100)}–{Math.round(c.range[1] * 100)}%)</span> : null)

function EngineBadge({ r }) {
  return r?.on_device
    ? <Badge tone="amber"><Cpu className="h-3 w-3" />On this device</Badge>
    : <Badge tone="neutral"><Server className="h-3 w-3" />Server AI</Badge>
}

const AREA_STYLE = { bare_areas: ['#22d3ee', 'Bare or thin', 'rgba(34,211,238,0.18)'], flake_areas: ['#ffffff', 'Flakes', 'rgba(255,255,255,0.22)'], red_areas: ['#ef4444', 'Redness', 'rgba(239,68,68,0.18)'] }

function ScalpResult({ r, preview }) {
  const [show, setShow] = useState({ bare_areas: true, flake_areas: true, red_areas: true })
  const a = r.areas
  const top = r.conditions[0]
  return (
    <div className="chk-in space-y-4" data-testid="scalp-result">
      {r.warning && <p className="rounded-2xl bg-amber-50 p-3 text-sm font-semibold text-amber-800 dark:bg-amber-500/10 dark:text-amber-300" data-testid="scalp-warning">{r.warning}</p>}
      <div className="grid gap-4 sm:grid-cols-[minmax(0,240px)_1fr]">
        <div>
          <div className="relative overflow-hidden rounded-2xl ring-1 ring-line">
            <img src={preview} alt="Scalp with the outlined areas" className="block w-full" />
            {a && (
              <svg viewBox="0 0 1 1" preserveAspectRatio="none" className="pointer-events-none absolute inset-0 h-full w-full" data-testid="scalp-areas">
                {Object.entries(AREA_STYLE).map(([k, [stroke, , fill]]) => show[k] && (a[k] || []).map((p, i) => (
                  <polygon key={`${k}${i}`} points={p.map(([x, y]) => `${x},${y}`).join(' ')} fill={fill} stroke={stroke} strokeWidth="0.006" strokeLinejoin="round" />
                )))}
              </svg>
            )}
          </div>
          {a && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {Object.entries(AREA_STYLE).map(([k, [stroke, label]]) => (a[k] || []).length > 0 && (
                <button key={k} type="button" onClick={() => setShow((s) => ({ ...s, [k]: !s[k] }))} className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-bold ring-1 ring-line ${show[k] ? 'bg-surface text-ink' : 'bg-subtle text-muted line-through'}`}>
                  <span className="h-2.5 w-2.5 rounded-full ring-1 ring-black/20" style={{ background: stroke }} />{label}
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-xs font-bold uppercase tracking-wide text-muted">Most like</p>
              <p className="text-xl font-extrabold text-ink">{top.name}</p>
              <p className="text-sm text-muted">{Math.round(top.probability * 100)}% <Range c={top} /></p>
            </div>
            <EngineBadge r={r} />
          </div>
          <BarList items={r.conditions.map((c) => ({ label: c.name, value: Math.round(c.probability * 100), total: 100, right: pctTxt(c.probability) }))} />
          {a && (
            <div className="rounded-2xl bg-subtle p-3 text-sm" data-testid="scalp-area-summary">
              <p className="mb-1 text-xs font-bold uppercase tracking-wide text-muted">Areas on the photo (estimate)</p>
              <ul className="space-y-0.5 text-ink2">{a.summary.map((s) => <li key={s}>{s}</li>)}</ul>
              <p className="mt-1 text-[11px] text-muted">Found by image analysis (hair strands and skin colour), not a trained outline model. Works best with dark hair in good light.</p>
            </div>
          )}
        </div>
      </div>
      <CareCard care={r.care} />
      <p className="text-xs text-muted">{r.note}</p>
    </div>
  )
}

function ScaleShape({ s }) {
  if (!s) return null
  if (s.polygon) return <polygon points={s.polygon.map(([x, y]) => `${x},${y}`).join(' ')} fill="rgba(250,204,21,0.2)" stroke="#facc15" strokeWidth="0.006" />
  if (s.line) return <line x1={s.line[0][0]} y1={s.line[0][1]} x2={s.line[1][0]} y2={s.line[1][1]} stroke="#facc15" strokeWidth="0.008" />
  if (s.circle) return <ellipse cx={s.circle[0]} cy={s.circle[1]} rx={s.circle[2]} ry={s.circle[2]} fill="none" stroke="#facc15" strokeWidth="0.006" />
  return null
}

const TREND = { smaller: [TrendingDown, 'text-emerald-700', 'Getting smaller'], larger: [TrendingUp, 'text-red-600', 'Getting larger'], 'about the same': [Minus, 'text-amber-700', 'About the same'] }

function Change({ ch }) {
  if (!ch) return null
  const [Icon, cls, txt] = TREND[ch.trend]
  const unit = ch.unit === 'cm2' ? ' cm²' : ''
  const fmt = (v) => (ch.unit === 'cm2' ? v.toFixed(2) : pctTxt(v))
  return (
    <p className={`flex flex-wrap items-center gap-1.5 text-sm font-semibold ${cls}`} data-testid="wound-change">
      <Icon className="h-4 w-4" /> {txt}: {fmt(ch.from)}{unit} → {fmt(ch.to)}{unit} ({ch.percent > 0 ? '+' : ''}{ch.percent}%) in {Math.round(ch.days)} day{Math.round(ch.days) === 1 ? '' : 's'}
      {ch.cm2_per_week != null && <span className="font-normal text-muted">· {ch.cm2_per_week} cm²/week</span>}
    </p>
  )
}

function WoundResult({ w, preview }) {
  const o = w.outline || {}
  const area = o.area || {}
  const sev = w.severity?.[0]
  return (
    <div className="chk-in space-y-4" data-testid="wound-result">
      {w.warning && <p className="rounded-2xl bg-amber-50 p-3 text-sm font-semibold text-amber-800 dark:bg-amber-500/10 dark:text-amber-300" data-testid="wound-warning">{w.warning}</p>}
      <div className="grid gap-4 sm:grid-cols-[minmax(0,240px)_1fr]">
        <div className="relative self-start overflow-hidden rounded-2xl ring-1 ring-line">
          <img src={preview || mediaUrl(w.image_url)} alt="Wound with its outline" className="block w-full" />
          <svg viewBox="0 0 1 1" preserveAspectRatio="none" className="pointer-events-none absolute inset-0 h-full w-full" data-testid="wound-outline">
            {(o.outline || []).map((p, i) => <polygon key={i} points={p.map(([x, y]) => `${x},${y}`).join(' ')} fill="rgba(34,211,238,0.15)" stroke="#22d3ee" strokeWidth="0.006" />)}
            <ScaleShape s={w.scale} />
          </svg>
        </div>
        <div className="space-y-3">
          {w.types?.length > 0 && (
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="text-xs font-bold uppercase tracking-wide text-muted">Looks like</p>
                <p className="text-xl font-extrabold text-ink">{w.types[0].name} <span className="text-sm font-semibold text-muted">{Math.round(w.types[0].probability * 100)}%</span></p>
                {sev && <Badge tone={sev.name === 'Severe' ? 'red' : sev.name === 'Moderate' ? 'amber' : 'green'}>{sev.name} · {Math.round(sev.probability * 100)}%</Badge>}
              </div>
              <EngineBadge r={w} />
            </div>
          )}
          {o.found ? (
            <div className="grid grid-cols-2 gap-2 text-sm">
              <div className="rounded-2xl bg-subtle p-3"><p className="text-xs text-muted">Area</p><p className="text-lg font-bold text-ink" data-testid="wound-area">{area.cm2 != null ? `${area.cm2} cm²` : pctTxt(area.fraction || 0)}</p>{area.cm2 == null && <p className="text-[11px] text-muted">of the photo · add a scale for cm²</p>}</div>
              <div className="rounded-2xl bg-subtle p-3"><p className="text-xs text-muted">Longest length</p><p className="text-lg font-bold text-ink">{o.diameter?.mm != null ? `${(o.diameter.mm / 10).toFixed(1)} cm` : pctTxt(o.diameter?.fraction || 0)}</p></div>
              {w.scale && (
                <p className="col-span-2 flex items-center gap-1.5 rounded-xl bg-yellow-50 px-3 py-2 text-xs font-semibold text-yellow-900 dark:bg-yellow-500/10 dark:text-yellow-200" data-testid="wound-scale">
                  <Ruler className="h-3.5 w-3.5" /> Scale: {w.scale.method === 'tapped' ? 'the two points you tapped' : `${w.scale.label}, found automatically`}{w.scale.confidence ? ` (${Math.round(w.scale.confidence * 100)}% sure)` : ''}
                </p>
              )}
              {o.tissue && Object.keys(o.tissue).length > 0 && (
                <div className="col-span-2 rounded-2xl bg-subtle p-3">
                  <p className="text-xs text-muted">Wound bed colour (rough)</p>
                  <div className="mt-1 flex h-3 overflow-hidden rounded-full">
                    <span style={{ width: pctTxt(o.tissue.red) }} className="bg-red-500" /><span style={{ width: pctTxt(o.tissue.yellow) }} className="bg-yellow-400" /><span style={{ width: pctTxt(o.tissue.black) }} className="bg-neutral-800" />
                  </div>
                  <p className="mt-1 text-[11px] text-muted">red (healing tissue) {pctTxt(o.tissue.red)} · yellow (slough) {pctTxt(o.tissue.yellow)} · black (dead tissue) {pctTxt(o.tissue.black)}</p>
                </div>
              )}
            </div>
          ) : w.outline && <p className="text-sm text-amber-700">The AI could not outline the wound; photograph it straight on, filling most of the frame.</p>}
          <Change ch={w.change} />
        </div>
      </div>
      <CareCard care={w.care} notes={w.care_notes || []} />
      <p className="text-xs font-semibold text-red-700 dark:text-red-300">{w.urgent}</p>
      {w.on_device && <p className="text-xs text-muted">Checked on this device: not saved to the healing chart. The server adds the automatic scale and saves each photo.</p>}
    </div>
  )
}

function HealingChart({ g }) {
  const ct = useChartTheme()
  const cm = g.series.every((s) => s.area_cm2 != null)
  const data = g.series.map((s) => ({ date: s.created_at, v: cm ? s.area_cm2 : s.area_fraction != null ? +(s.area_fraction * 100).toFixed(2) : null }))
  if (data.filter((d) => d.v != null).length < 2) return <p className="text-xs text-muted">Add another photo of this wound later to see the healing chart.</p>
  return (
    <div className="h-44" data-testid="healing-chart">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: -12 }}>
          <CartesianGrid strokeDasharray="3 3" stroke={ct.grid} />
          <XAxis dataKey="date" tickFormatter={fmtDay} tick={{ fontSize: 11, fill: ct.axis }} />
          <YAxis tick={{ fontSize: 11, fill: ct.axis }} unit={cm ? '' : '%'} />
          <Tooltip contentStyle={ct.tooltip} labelFormatter={fmtDate} formatter={(v) => [cm ? `${v} cm²` : `${v}% of photo`, 'Area']} />
          <Line type="monotone" dataKey="v" stroke={ct.after} strokeWidth={2.5} dot={{ r: 3 }} connectNulls />
        </LineChart>
      </ResponsiveContainer>
    </div>
  )
}

function Healing({ groups, onRemove }) {
  return (
    <Card className="chk-in">
      <CardHeader icon={TrendingDown} title="Healing over time" subtitle="Each named wound, its area on every photo and the change since the first" />
      <div className="p-5">
        {groups?.length === 0 && <p className="text-sm text-muted">No wounds yet. Give the wound a name and check it again every few days.</p>}
        <div className="grid gap-4 lg:grid-cols-2">
          {(groups || []).map((g) => (
            <div key={g.wound_name + g.last.id} className="rounded-2xl bg-subtle p-4" data-testid="wound-group">
              <div className="mb-2 flex items-start justify-between gap-2">
                <div><p className="font-bold text-ink">{g.wound_name}</p><p className="text-xs text-muted">{g.count} photo{g.count === 1 ? '' : 's'} · last {fmtDate(g.last.created_at)}{g.last.wound_type ? ` · ${g.last.wound_type}` : ''}</p></div>
                <img src={mediaUrl(g.last.image_url)} alt="" className="h-12 w-12 rounded-xl object-cover" />
              </div>
              <Change ch={g.change} />
              <HealingChart g={g} />
              <div className="mt-2 flex flex-wrap gap-1.5">
                {g.series.map((s) => (
                  <span key={s.id} className="inline-flex items-center gap-1 rounded-full bg-surface px-2 py-0.5 text-[11px] text-muted">
                    {fmtDay(s.created_at)}<button type="button" onClick={() => onRemove(s.id)} aria-label="Delete this photo" className="hover:text-red-600"><Trash2 className="h-3 w-3" /></button>
                  </span>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </Card>
  )
}

function Empty({ kind }) {
  const c = COPY[kind]
  return (
    <Card className="flex min-h-[420px] flex-col items-center justify-center p-8 text-center" data-testid="checks-empty">
      <CheckArt kind={kind} className="h-40 w-40" />
      <h2 className="mt-4 text-2xl font-extrabold text-ink">Your results will appear here</h2>
      <p className="mt-1 max-w-sm text-sm text-muted">{c.empty}</p>
      <div className="mt-6 grid w-full max-w-md grid-cols-3 gap-2" id="checks-howto">
        {c.steps.map(([n, t, d], i) => (
          <div key={n} className="chk-in rounded-2xl bg-subtle p-3" style={{ animationDelay: `${0.1 + i * 0.12}s` }}>
            <span className="mx-auto flex h-6 w-6 items-center justify-center rounded-full bg-brand-600 text-[11px] font-bold text-white">{n}</span>
            <p className="mt-1.5 text-xs font-bold text-ink">{t}</p>
            <p className="text-[10px] text-muted">{d}</p>
          </div>
        ))}
      </div>
    </Card>
  )
}

/** Runs a check on the server, or on this device when chosen in Settings or when the server cannot be reached. */
export async function runCheck(kind, file, opts = {}) {
  const engine = getEngine()
  const onDevice = () => (kind === 'scalp' ? deviceScalp(file) : deviceWound(file, { mmPerPx: opts.scale_mm && opts.scale_px ? opts.scale_mm / opts.scale_px : null }))
  if (engine === 'device') return onDevice()
  try {
    return kind === 'scalp' ? await checksApi.scalp(file) : await checksApi.wound(file, opts)
  } catch (e) {
    if (engine === 'auto' && unreachable(e) && await deviceAvailable()) return onDevice()
    throw e
  }
}

function Check({ kind, available }) {
  const toast = useToast()
  const [file, setFile] = useState(null)
  const [preview, setPreview] = useState(null)
  const [dims, setDims] = useState(null)
  const [busy, setBusy] = useState(false)
  const [res, setRes] = useState(null)
  const [err, setErr] = useState('')
  const [name, setName] = useState('')
  const [points, setPoints] = useState([])
  const [mm, setMm] = useState('10')
  const [coin, setCoin] = useState('')
  const [manual, setManual] = useState(false)
  const [groups, setGroups] = useState(null)
  const c = COPY[kind]
  const load = () => (kind === 'wound' ? checksApi.wounds().then(setGroups).catch(() => setGroups([])) : null)
  useEffect(() => { load() }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const clear = () => { setFile(null); setPreview(null); setRes(null); setErr(''); setPoints([]); setManual(false) }
  const choose = async (f) => {
    const s = await shrinkImage(f)
    const url = URL.createObjectURL(s)
    setFile(s); setPreview(url); setPoints([]); setRes(null); setErr('')
    const im = new Image()
    im.onload = () => setDims([im.naturalWidth, im.naturalHeight])
    im.src = url
  }
  const scalePx = points.length === 2 && dims ? Math.hypot((points[0][0] - points[1][0]) * dims[0], (points[0][1] - points[1][1]) * dims[1]) : null
  const run = async () => {
    setBusy(true); setErr(''); setRes(null)
    try {
      const opts = kind === 'wound' ? { wound_name: name.trim() || 'My wound', scale_mm: scalePx ? Number(mm) : null, scale_px: scalePx ? +scalePx.toFixed(1) : null, coin_mm: coin ? Number(coin) : null } : {}
      const r = await runCheck(kind, file, opts)
      if (r.on_device && typeof indexedDB !== 'undefined') {
        // 9.10 offline sync: keep the photo on this device and save the check on the server when it is reachable
        try { await enqueue(file, kind === 'wound' ? opts : {}, kind); r.queued = true } catch { /* private mode: no storage */ }
      }
      setRes(r)
      if (kind === 'wound' && !r.on_device) { load(); toast.success('Wound saved', r.wound_name) }
      if (r.queued) toast.info('Saved on this phone', kind === 'wound' ? 'It goes into the healing chart when the server is reachable.' : 'The server checks it again when it is reachable.')
    } catch (e) { setErr(errorMessage(e)); toast.error('Not analysed', errorMessage(e)) } finally { setBusy(false) }
  }
  const remove = async (id) => { try { await checksApi.removeWound(id); load() } catch (e) { toast.error('Not deleted', errorMessage(e)) } }
  const names = useMemo(() => (groups || []).map((g) => g.wound_name), [groups])
  if (!available) return <Card className="p-6 text-sm text-muted">The {c.title.toLowerCase()} model is not installed on this server, and this device has no offline copy.</Card>
  return (
    <div className="space-y-6" data-testid={kind === 'scalp' ? 'scalp-check' : 'wound-check'}>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,370px)_minmax(0,1fr)]">
        <div className="space-y-4">
          <AddPhoto kind={kind} preview={preview} file={file} onFile={choose} onClear={clear} busy={busy} />
          {kind === 'wound' && (
            <Card className="p-0">
              <details className="group" open>
                <summary className="flex cursor-pointer list-none items-center gap-2 p-5 text-sm font-semibold text-ink [&::-webkit-details-marker]:hidden"><span className="flex h-5 w-5 items-center justify-center rounded-full bg-brand-600 text-[11px] text-white">2</span> Wound details <span className="text-xs font-normal text-muted">(for the healing chart)</span><ChevronDown className="ml-auto h-4 w-4 text-muted transition group-open:rotate-180" /></summary>
                <div className="space-y-3 px-5 pb-5">
                  <label className="block"><span className="label">Which wound?</span>
                    <input list="wound-names" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="e.g. Left heel burn" className="input" data-testid="wound-name" />
                    <datalist id="wound-names">{names.map((n) => <option key={n} value={n} />)}</datalist>
                  </label>
                  <label className="block"><span className="label">Coin beside the wound? Its width in mm (optional)</span>
                    <input type="number" min="5" max="60" step="0.01" value={coin} onChange={(e) => setCoin(e.target.value)} placeholder="e.g. 25" className="input" data-testid="wound-coin" />
                  </label>
                  <p className="text-xs text-muted"><Ruler className="mr-1 inline h-3.5 w-3.5" />The scale sticker or a ruler is found by itself. No scale in the photo?{' '}
                    <button type="button" onClick={() => setManual((v) => !v)} className="font-semibold text-accent disabled:opacity-50" disabled={!preview} data-testid="scale-manual">Tap two points instead</button></p>
                  {manual && preview && (
                    <div className="space-y-2">
                      <ScalePicker src={preview} points={points} setPoints={setPoints} />
                      {points.length === 2 && (
                        <p className="flex flex-wrap items-center gap-2 text-sm text-ink2">Distance between the points:
                          <input type="number" min="1" max="500" step="0.5" value={mm} onChange={(e) => setMm(e.target.value)} className="w-20 rounded-lg border border-line bg-surface px-2 py-1 text-ink" aria-label="Distance in mm" /> mm
                          <button type="button" onClick={() => setPoints([])} className="text-xs font-semibold text-accent"><X className="inline h-3 w-3" /> clear</button></p>
                      )}
                    </div>
                  )}
                </div>
              </details>
            </Card>
          )}
          <Button size="lg" className="w-full" onClick={run} disabled={busy || !file} data-testid={kind === 'scalp' ? 'scalp-run' : 'wound-run'}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : kind === 'scalp' ? <Scissors className="h-4 w-4" /> : <Bandage className="h-4 w-4" />} {busy ? c.busy : c.action}
          </Button>
        </div>
        <div className="min-w-0">
          {err && <ErrorAlert>{err}</ErrorAlert>}
          {busy && !res && (
            <Card className="flex min-h-[420px] flex-col items-center justify-center p-8 text-center" data-testid="checks-busy">
              <CheckArt kind={kind} className="h-32 w-32" />
              <p className="mt-4 flex items-center gap-2 text-sm font-semibold text-ink"><Loader2 className="h-4 w-4 animate-spin" /> {c.busy}</p>
            </Card>
          )}
          {!busy && !res && !err && <Empty kind={kind} />}
          {res && (
            <Card className="p-5">
              {kind === 'scalp' ? <ScalpResult r={res} preview={preview} /> : <WoundResult w={res} preview={preview} />}
              {kind === 'wound' && res.image_url && <div className="mt-4"><ExtraModels image={res.image_url} kind="wound" /></div>}
            </Card>
          )}
        </div>
      </div>
      {kind === 'wound' && <Healing groups={groups} onRemove={remove} />}
    </div>
  )
}

export default function Checks() {
  const { can } = useAuth()
  const [params, setParams] = useSearchParams()
  const [av, setAv] = useState(null)
  useEffect(() => {
    checksApi.available().then(setAv).catch(async () => {
      const dev = await deviceAvailable()           // offline: the copies inside the app
      setAv({ scalp: dev, wound: dev, offline: true })
    })
  }, [])
  const tabs = [can('scalp_check') && ['scalp', 'Hair & scalp'], can('wound_check') && ['wound', 'Wound & burn']].filter(Boolean)
  const tab = tabs.some((t) => t[0] === params.get('tab')) ? params.get('tab') : tabs[0]?.[0]
  return (
    <div className="animate-fadein">
      <PageHeader eyebrow="Clinical" title="Hair, scalp & wound checks" subtitle="Hair-loss pattern, dandruff and scalp psoriasis; wound and burn type, size and healing over time, with treatment options. Decision support only.">
        {tabs.length > 1 && <Segmented size="md" value={tab} onChange={(t) => setParams({ tab: t })} options={tabs} />}
      </PageHeader>
      {!tabs.length ? <p className="text-sm text-muted">These checks are switched off for your role.</p>
        : !av ? <p className="flex items-center gap-2 p-5 text-sm text-muted"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>
          : (
            <>
              {av.offline && <p className="mb-4 flex items-center gap-2 rounded-2xl bg-amber-50 p-3 text-sm font-semibold text-amber-900 dark:bg-amber-500/10 dark:text-amber-200"><Cpu className="h-4 w-4" /> The server is not reachable: the checks run on this device.</p>}
              <Check key={tab} kind={tab} available={tab === 'scalp' ? av.scalp : (av.wound || av.wound_outline)} />
            </>
          )}
      <p className="mt-4 flex items-center gap-1.5 text-xs text-muted"><Sparkles className="h-3.5 w-3.5" /> Trained on DermNet scalp photos and open wound datasets; results are a guide, not a diagnosis.</p>
    </div>
  )
}
