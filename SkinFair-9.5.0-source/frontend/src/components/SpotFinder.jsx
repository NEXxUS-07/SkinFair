import { useEffect, useState } from 'react'
import { Crosshair, Loader2 } from 'lucide-react'
import { mediaUrl, reviewApi } from '../utils/api'

const COLOR = { high: '#ef4444', low: '#22c55e', medium: '#f59e0b' }

/** Spot finder: boxes around each lesion the RF-DETR detector finds in the photo, with type and confidence.
 *  Loads after the result is shown (never slows the result down). */
export default function SpotFinder({ id, image, className = '' }) {
  const [d, setD] = useState(null)
  const [err, setErr] = useState(false)
  const [ratio, setRatio] = useState(null)
  useEffect(() => {
    let alive = true
    setD(null); setErr(false)
    if (id) reviewApi.spots(id).then((r) => alive && setD(r)).catch(() => alive && setErr(true))
    return () => { alive = false }
  }, [id])
  if (err || d?.available === false) return null
  const src = image?.startsWith('blob:') ? image : mediaUrl(image)
  return (
    <div className={`rounded-2xl bg-subtle p-3 ${className}`}>
      <div className="mb-2 flex items-center justify-between gap-2">
        <p className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-muted"><Crosshair className="h-3.5 w-3.5 text-accent" /> Spot finder</p>
        {!d ? <span className="flex items-center gap-1 text-xs text-muted"><Loader2 className="h-3 w-3 animate-spin" /> finding spots…</span>
          : <span className="text-xs text-muted">{d.spots.length ? `${d.spots.length} spot${d.spots.length > 1 ? 's' : ''} found` : 'no clear spot found'}</span>}
      </div>
      <div className="relative mx-auto w-full max-w-md overflow-hidden rounded-xl bg-black/5" style={ratio ? { aspectRatio: ratio } : undefined}>
        <img src={src} alt="Photo with the spots marked" className="block h-full w-full object-contain"
          onLoad={(e) => setRatio(`${e.currentTarget.naturalWidth} / ${e.currentTarget.naturalHeight}`)} />
        {d?.spots.map((s, i) => {
          const [x1, y1, x2, y2] = s.box
          const c = COLOR[s.risk] || '#22c55e'
          return (
            <div key={i} className="pointer-events-none absolute rounded-md" style={{ left: `${x1 * 100}%`, top: `${y1 * 100}%`, width: `${(x2 - x1) * 100}%`, height: `${(y2 - y1) * 100}%`, boxShadow: `0 0 0 2px ${c}, 0 0 0 4px rgba(0,0,0,.25)` }}>
              <span className="absolute -top-6 left-0 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[11px] font-bold text-white shadow" style={{ background: c }}>{i + 1}. {s.name} · {Math.round(s.score * 100)}%</span>
            </div>
          )
        })}
      </div>
      {d && <p className="mt-2 text-[10.5px] leading-snug text-muted">{d.credit}. A second, independent AI that locates spots; the diagnosis above comes from the main models.</p>}
    </div>
  )
}
