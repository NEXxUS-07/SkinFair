import { parseTime, tzOptions } from './clock'
export const CLASSES = ['akiec', 'bcc', 'bkl', 'df', 'mel', 'nv', 'vasc']

export const CLASS_META = {
  akiec: { name: "Actinic keratoses", full: "Actinic keratoses / Bowen's disease", color: '#D97706', risk: 'medium',
    blurb: 'Pre-cancerous scaly patch from sun damage; may progress to squamous cell carcinoma.' },
  bcc: { name: 'Basal cell carcinoma', full: 'Basal cell carcinoma', color: '#EA580C', risk: 'high',
    blurb: 'Most common skin cancer; slow-growing, rarely spreads, but requires treatment.' },
  bkl: { name: 'Benign keratosis', full: 'Benign keratosis-like lesions', color: '#0D9488', risk: 'low',
    blurb: 'Non-cancerous growths such as seborrhoeic keratoses and solar lentigines.' },
  df: { name: 'Dermatofibroma', full: 'Dermatofibroma', color: '#7C3AED', risk: 'low',
    blurb: 'Benign firm nodule of fibrous tissue, commonly on the legs.' },
  mel: { name: 'Melanoma', full: 'Melanoma', color: '#DC2626', risk: 'high',
    blurb: 'High-risk malignant skin lesion — early specialist review is strongly advised.' },
  nv: { name: 'Melanocytic nevi', full: 'Melanocytic nevi', color: '#16A34A', risk: 'low',
    blurb: 'Common benign mole made of pigment-producing cells.' },
  vasc: { name: 'Vascular lesion', full: 'Vascular lesions', color: '#DB2777', risk: 'low',
    blurb: 'Blood-vessel lesions such as cherry angiomas and angiokeratomas.' },
}

export const RISK_STYLE = {
  high: 'bg-red-50 text-red-700 ring-red-600/20',
  medium: 'bg-amber-50 text-amber-700 ring-amber-600/20',
  low: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20',
}

export const pct = (v, d = 1) => (v == null || Number.isNaN(v) ? '—' : `${(v * 100).toFixed(d)}%`)
/** "60–75%" when the AI gave a range (where its models agree), else the single value. */
export const pctRange = (v, range) => {
  if (!Array.isArray(range) || range.length !== 2 || range.some((x) => x == null)) return pct(v, 0)
  const lo = Math.round(range[0] * 100); const hi = Math.round(range[1] * 100)
  return lo === hi ? `${lo}%` : `${lo}–${hi}%`
}
export const num = (v, d = 3) => (v == null || Number.isNaN(v) ? '—' : Number(v).toFixed(d))
export const fmtDate = (s) =>
  parseTime(s).toLocaleString(undefined, { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', ...tzOptions() })

export const SITES = ['abdomen', 'acral', 'back', 'chest', 'ear', 'face', 'foot', 'genital', 'hand', 'lower extremity',
  'neck', 'scalp', 'trunk', 'upper extremity', 'unknown']

export const fmtDay = (s) => parseTime(s).toLocaleDateString(undefined, { day: 'numeric', month: 'short', ...tzOptions() })
export const timeAgo = (s) => {
  const m = Math.round((Date.now() - parseTime(s).getTime()) / 60000)
  if (m < 1) return 'just now'
  if (m < 60) return `${m} min ago`
  const h = Math.round(m / 60)
  if (h < 24) return `${h} h ago`
  const d = Math.round(h / 24)
  return d < 30 ? `${d} d ago` : fmtDay(s)
}

/** Safety net: high-risk classes with >= 20% probability that were not the top prediction. */
export const SAFETY_THRESHOLD = 0.2
export const highRiskAlternatives = (r) => (!r?.all_class_scores ? [] : Object.entries(r.all_class_scores)
  .filter(([c, p]) => c !== r.predicted_class && CLASS_META[c]?.risk === 'high' && p >= SAFETY_THRESHOLD)
  .sort((a, b) => b[1] - a[1]))
