import { useState } from 'react'
import { Layers } from 'lucide-react'
import { mediaUrl } from '../utils/api'
import { Segmented } from './ui'

/** Original image with the heat map blended on top (opacity slider) or side-by-side. 9.8: with `outlines` (the AI's
 *  lesion outline, [[x, y], ...] as fractions) a cyan border can be drawn over both, to see whether the heat sits on
 *  the spot. The photo is stretched to the square like the heat map, so the layers line up exactly. */
function OutlineSvg({ outlines }) {
  return (
    <svg viewBox="0 0 1 1" preserveAspectRatio="none" className="pointer-events-none absolute inset-0 h-full w-full" data-testid="heat-outline">
      {outlines.map((o, i) => <polygon key={i} points={o.map(([x, y]) => `${x},${y}`).join(' ')} fill="none" stroke="#22d3ee" strokeWidth="0.007" strokeDasharray="0.02 0.01" />)}
    </svg>
  )
}

export default function HeatmapViewer({ image, heatmap, label, outlines }) {
  const [mode, setMode] = useState('overlay')
  const [showOutline, setShowOutline] = useState(true)
  const hasOutline = outlines?.length > 0
  const [alpha, setAlpha] = useState(0.7)
  const src = (u) => (u?.startsWith('blob:') ? u : mediaUrl(u))
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <Segmented value={mode} onChange={setMode} options={[['overlay', 'Overlay'], ['split', 'Side by side']]} />
          {hasOutline && <label className="flex items-center gap-1.5 text-xs font-semibold text-ink2"><input type="checkbox" checked={showOutline} onChange={(e) => setShowOutline(e.target.checked)} className="accent-cyan-500" /> Spot outline</label>}
        </div>
        {mode === 'overlay' && heatmap && (
          <label className="flex items-center gap-2 text-xs text-muted">
            <Layers className="h-3.5 w-3.5" /> Heatmap
            <input type="range" min={0} max={1} step={0.05} value={alpha} onChange={(e) => setAlpha(+e.target.value)} className="w-28 accent-brand-600" aria-label="Heatmap opacity" />
            <span className="w-8 tabular-nums">{Math.round(alpha * 100)}%</span>
          </label>
        )}
      </div>
      {mode === 'overlay' ? (
        <div className="relative mx-auto aspect-square w-full max-w-md overflow-hidden rounded-xl ring-1 ring-line">
          <img src={src(image)} alt="lesion" className="absolute inset-0 h-full w-full object-fill" />
          {heatmap && <img src={src(heatmap)} alt="Heat map" className="absolute inset-0 h-full w-full object-fill transition-opacity" style={{ opacity: alpha }} />}
          {hasOutline && showOutline && <OutlineSvg outlines={outlines} />}
          <div className="absolute bottom-2 left-2 rounded-md bg-black/55 px-2 py-1 text-[11px] font-medium text-white backdrop-blur">{label || 'Heat map'}</div>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-3">
          <figure><div className="relative"><img src={src(image)} alt="original" className="aspect-square w-full rounded-xl object-fill ring-1 ring-line" />{hasOutline && showOutline && <OutlineSvg outlines={outlines} />}</div><figcaption className="mt-1.5 text-center text-xs text-muted">Original</figcaption></figure>
          <figure>{heatmap ? <div className="relative"><img src={src(heatmap)} alt="Heat map" className="aspect-square w-full rounded-xl object-fill ring-1 ring-line" />{hasOutline && showOutline && <OutlineSvg outlines={outlines} />}</div> : <div className="flex aspect-square items-center justify-center rounded-xl bg-subtle text-xs text-muted">n/a</div>}<figcaption className="mt-1.5 text-center text-xs text-muted">{label || 'Heat map'}</figcaption></figure>
        </div>
      )}
      <div className="mt-3 flex items-center justify-center gap-2 text-[11px] text-muted">
        <span>low attention</span><span className="h-2 w-32 rounded-full bg-[linear-gradient(90deg,#00008f,#0040ff,#00e0ff,#80ff80,#ffe000,#ff4000,#800000)]" /><span>high attention</span>
      </div>
    </div>
  )
}
