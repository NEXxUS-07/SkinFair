import { useState } from 'react'
import { Layers } from 'lucide-react'
import { mediaUrl } from '../utils/api'
import { Segmented } from './ui'

/** Original image with the Grad-CAM overlay blended on top (opacity slider) or side-by-side. */
export default function HeatmapViewer({ image, heatmap, label }) {
  const [mode, setMode] = useState('overlay')
  const [alpha, setAlpha] = useState(0.7)
  const src = (u) => (u?.startsWith('blob:') ? u : mediaUrl(u))
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <Segmented value={mode} onChange={setMode} options={[['overlay', 'Overlay'], ['split', 'Side by side']]} />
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
          <img src={src(image)} alt="lesion" className="absolute inset-0 h-full w-full object-cover" />
          {heatmap && <img src={src(heatmap)} alt="Grad-CAM" className="absolute inset-0 h-full w-full object-cover transition-opacity" style={{ opacity: alpha }} />}
          <div className="absolute bottom-2 left-2 rounded-md bg-black/55 px-2 py-1 text-[11px] font-medium text-white backdrop-blur">{label || 'Grad-CAM'}</div>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-3">
          <figure><img src={src(image)} alt="original" className="aspect-square w-full rounded-xl object-cover ring-1 ring-line" /><figcaption className="mt-1.5 text-center text-xs text-muted">Original</figcaption></figure>
          <figure>{heatmap ? <img src={src(heatmap)} alt="Grad-CAM" className="aspect-square w-full rounded-xl object-cover ring-1 ring-line" /> : <div className="flex aspect-square items-center justify-center rounded-xl bg-subtle text-xs text-muted">n/a</div>}<figcaption className="mt-1.5 text-center text-xs text-muted">Grad-CAM</figcaption></figure>
        </div>
      )}
      <div className="mt-3 flex items-center justify-center gap-2 text-[11px] text-muted">
        <span>low attention</span><span className="h-2 w-32 rounded-full bg-[linear-gradient(90deg,#00008f,#0040ff,#00e0ff,#80ff80,#ffe000,#ff4000,#800000)]" /><span>high attention</span>
      </div>
    </div>
  )
}
