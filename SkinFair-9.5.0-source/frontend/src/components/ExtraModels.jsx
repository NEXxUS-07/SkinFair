import { useEffect, useState } from 'react'
import { Puzzle } from 'lucide-react'
import { pluginApi } from '../utils/api'

/** 9.8 plugins: extra AI models a super admin added (ONNX), run on this photo. Advisory only. */
export default function ExtraModels({ image, kind }) {
  const [res, setRes] = useState(null)
  useEffect(() => {
    if (!image || !/^\/static\/uploads\/[0-9a-f]{32}\.jpg$/.test(image)) return
    let live = true
    pluginApi.run(image, kind).then((x) => live && setRes(x)).catch(() => {})
    return () => { live = false }
  }, [image, kind])
  if (!res?.length) return null
  return (
    <div className="border-t border-line px-5 py-4" data-testid="extra-models">
      <p className="mb-2 flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-muted"><Puzzle className="h-3.5 w-3.5" /> Extra models</p>
      <div className="grid gap-3 sm:grid-cols-2">
        {res.map((p) => (
          <div key={p.id} className="rounded-2xl p-3 ring-1 ring-line">
            <p className="text-sm font-bold text-ink">{p.name} {p.version && <span className="text-xs font-normal text-muted">v{p.version}</span>}</p>
            {p.error ? <p className="text-xs text-red-600">Could not run: {p.error}</p> : (
              <ul className="mt-1 space-y-0.5 text-sm">
                {p.results.slice(0, 3).map((x) => <li key={x.label} className="flex justify-between gap-2"><span className="text-ink2">{x.label}</span><span className="tabular-nums text-muted">{(x.probability * 100).toFixed(1)}%</span></li>)}
              </ul>
            )}
            {p.credit && <p className="mt-1 text-[10px] text-muted">{p.credit}</p>}
          </div>
        ))}
      </div>
      <p className="mt-2 text-[11px] text-muted">Added by your administrator; advisory only, not part of the main result.</p>
    </div>
  )
}
