import { useEffect, useState } from 'react'
import { BrainCircuit, Loader2 } from 'lucide-react'
import api from '../utils/api'
import { CLASS_META } from '../utils/classes'

/** Second opinions from the extra AI models switched on in Admin → AI models (e.g. MedSigLIP). Hidden when none. */
export default function MedsiglipOpinion({ id, mainClass }) {
  const [list, setList] = useState(undefined)
  useEffect(() => {
    let alive = true
    setList(undefined)
    api.get(`/history/${id}/second-opinions`, { timeout: 180000 }).then((r) => alive && setList(r.data)).catch(() => alive && setList([]))
    return () => { alive = false }
  }, [id])
  if (list === undefined) return <div className="flex items-center gap-2 text-xs text-muted"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Second opinions…</div>
  if (!list.length) return null
  return (
    <div className="space-y-4">
      {list.map((d) => {
        const top = Object.entries(d.probs).sort((a, b) => b[1] - a[1]).slice(0, 3)
        const agrees = d.top === mainClass
        return (
          <div key={d.key}>
            <p className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-muted"><BrainCircuit className="h-3.5 w-3.5" /> Second opinion · {d.name}</p>
            <p className={`mt-1.5 text-sm font-semibold ${agrees ? 'text-emerald-700 dark:text-emerald-300' : 'text-amber-700 dark:text-amber-300'}`}>
              {agrees ? 'Agrees with the result' : `Suggests ${CLASS_META[d.top]?.name || d.top}`}
            </p>
            <ul className="mt-2 space-y-1.5">
              {top.map(([c, p]) => (
                <li key={c} className="flex items-center gap-2 text-xs">
                  <span className="w-40 truncate text-ink2">{CLASS_META[c]?.name || c}</span>
                  <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-subtle"><span className="block h-full rounded-full bg-accent" style={{ width: `${Math.round(p * 100)}%` }} /></span>
                  <span className="w-9 text-right tabular-nums text-muted">{Math.round(p * 100)}%</span>
                </li>
              ))}
            </ul>
            <p className="mt-2 text-[10.5px] text-muted">{d.weight ? `Counts for ${Math.round(d.weight * 1000) / 10}% of the result${d.mode === 'zero-shot' ? ' (not trained on skin lesions, so kept small)' : ''}. ` : 'Shown for comparison only; not part of the result. '}{d.credit}</p>
          </div>
        )
      })}
    </div>
  )
}
