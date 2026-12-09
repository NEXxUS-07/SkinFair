import { useEffect, useRef, useState } from 'react'
import { Crosshair, Flame, ScanSearch } from 'lucide-react'

// Where on a clinical photo the condition shows: a pointer, the affected area, separate spots (pimples, warts)
// and a heat map. All positions arrive as fractions (0-1) of the photo's width and height.
const SHORT = {
  'Acne and Rosacea': 'Acne',
  'Tinea, Ringworm, Candidiasis (Fungal)': 'Ringworm / fungal',
  'Warts, Molluscum and other Viral Infections': 'Wart',
  'Melanoma, Nevi and Moles': 'Mole',
  'Seborrheic Keratoses and other Benign Tumors': 'Growth',
  'Herpes, HPV and other STDs': 'Viral spot',
  'Psoriasis, Lichen Planus and related': 'Psoriasis',
  'Urticaria (Hives)': 'Hives',
  'Scabies, Lyme Disease and other Infestations/Bites': 'Bite / scabies',
}
export const shortName = (n) => SHORT[n] || (n || '').split(/[,(]/)[0].trim()
// conditions made of separate spots: show each spot; for patches (ringworm, eczema...) the area box says more
const SPOTTY = new Set(['Acne and Rosacea', 'Warts, Molluscum and other Viral Infections', 'Herpes, HPV and other STDs',
  'Scabies, Lyme Disease and other Infestations/Bites', 'Seborrheic Keratoses and other Benign Tumors', 'Melanoma, Nevi and Moles',
  'Actinic Keratosis, BCC and other Malignant Lesions', 'Vascular Tumors'])

function heatColor(v) {
  // transparent -> yellow -> orange -> red
  const r = 255
  const g = Math.round(230 - 190 * v)
  const b = Math.round(60 - 60 * v)
  return [r, g, b, Math.round(Math.max(0, v - 0.15) * 1.25 * 150)]
}

function Heat({ heat }) {
  const ref = useRef(null)
  useEffect(() => {
    const c = ref.current
    if (!c || !heat?.length) return
    const h = heat.length
    const w = heat[0].length
    c.width = w
    c.height = h
    const ctx = c.getContext('2d')
    const img = ctx.createImageData(w, h)
    heat.forEach((row, y) => row.forEach((v, x) => {
      const [r, g, b, a] = heatColor(v)
      img.data.set([r, g, b, a], (y * w + x) * 4)
    }))
    ctx.putImageData(img, 0, 0)
  }, [heat])
  return <canvas ref={ref} aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full" style={{ imageRendering: 'auto', filter: 'blur(6px)' }} />
}

const pc = (v) => `${(v * 100).toFixed(2)}%`

export default function LocationView({ src, loc }) {
  const [show, setShow] = useState(() => ({ pointer: true, spots: !!(loc?.boxes?.length || SPOTTY.has(loc?.condition)), heat: false }))
  if (!loc?.point) return null
  const [px, py] = loc.point
  const [x1, y1, x2, y2] = loc.box || [0, 0, 0, 0]
  const spots = (loc.spots || []).slice(0, 6)
  const boxes = loc.boxes || []
  const name = shortName(loc.condition)
  const below = py < 0.22 // label under the pointer when the pointer is near the top
  const toggle = (k) => setShow((s) => ({ ...s, [k]: !s[k] }))
  const chip = (k, Icon, label) => (
    <button type="button" onClick={() => toggle(k)} aria-pressed={show[k]}
      className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold ring-1 ring-inset transition ${show[k] ? 'bg-brand-600 text-white ring-brand-600' : 'bg-surface text-ink2 ring-line hover:bg-subtle'}`}>
      <Icon className="h-3.5 w-3.5" /> {label}
    </button>
  )
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {chip('pointer', Crosshair, 'Pointer')}
        {chip('spots', ScanSearch, boxes.length ? `Spots (${boxes.length})` : 'Spots')}
        {chip('heat', Flame, 'Heat map')}
      </div>
      <div className="flex justify-center rounded-xl bg-subtle p-2">
        <div className="relative inline-block max-w-full" data-testid="location-view">
          <img src={src} alt="Photo with the affected area marked" className="block max-h-[460px] w-auto max-w-full rounded-lg" />
          {show.heat && <Heat heat={loc.heat} />}
          {show.pointer && loc.box && (
            <div className="pointer-events-none absolute rounded-lg border-2 border-dashed border-amber-300 shadow-[0_0_0_1px_rgba(0,0,0,0.35)]"
              style={{ left: pc(x1), top: pc(y1), width: pc(x2 - x1), height: pc(y2 - y1) }} />
          )}
          {show.spots && boxes.map((b, i) => (
            <div key={`b${i}`} className="pointer-events-none absolute rounded-md border-2 border-cyan-300 shadow-[0_0_0_1px_rgba(0,0,0,0.4)]"
              title={`${b.name} ${Math.round(b.score * 100)}%`}
              style={{ left: pc(b.box[0]), top: pc(b.box[1]), width: pc(b.box[2] - b.box[0]), height: pc(b.box[3] - b.box[1]) }} />
          ))}
          {show.spots && !boxes.length && spots.map((s, i) => (
            <div key={`s${i}`} className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-cyan-300 shadow-[0_0_0_1px_rgba(0,0,0,0.4)]"
              style={{ left: pc(s.point[0]), top: pc(s.point[1]), width: `max(14px, ${pc(s.r * 2)})`, aspectRatio: '1' }} />
          ))}
          {show.pointer && (
            <div className="pointer-events-none absolute" style={{ left: pc(px), top: pc(py) }}>
              <span className="absolute -left-4 -top-4 h-8 w-8 animate-ping rounded-full bg-red-500/40" />
              <span className="absolute -left-3 -top-3 h-6 w-6 rounded-full border-[3px] border-white bg-red-600/80 shadow-lg ring-2 ring-red-600" />
              <span className={`absolute whitespace-nowrap rounded-md bg-red-600 px-2 py-0.5 text-xs font-bold text-white shadow-lg ${below ? 'top-5' : '-top-11'} ${px < 0.2 ? '-left-3' : px > 0.8 ? '-right-3' : 'left-1/2 -translate-x-1/2'}`}>
                {below ? '▲ ' : ''}{name} here{below ? '' : ' ▼'}
              </span>
            </div>
          )}
        </div>
      </div>
      <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5 text-xs text-muted">
        <span className="flex items-center gap-1.5"><span className="h-3 w-3 rounded-full bg-red-600 ring-2 ring-white" /> Pointer: clearest spot</span>
        <span className="flex items-center gap-1.5"><span className="h-3 w-4 rounded border-2 border-dashed border-amber-400" /> Affected area</span>
        <span className="flex items-center gap-1.5"><span className="h-3 w-3 rounded-full border-2 border-cyan-400" /> {boxes.length ? 'Each pimple (spot finder)' : 'Other spots'}</span>
      </div>
      <p className="mt-2 text-xs text-muted">
        Approximate. Found from how the skin differs from the person&apos;s own normal skin (redness, darkness, scale, rough surface) combined
        with the skin-condition model run on parts of the photo{boxes.length ? ', plus the spot finder for pimples' : ''}. Not a measurement.
      </p>
    </div>
  )
}
