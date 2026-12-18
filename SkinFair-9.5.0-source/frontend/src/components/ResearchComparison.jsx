import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { LogoMark } from './Logo'
import api, { mediaUrl } from '../utils/api'
import { CLASS_META, CLASSES, pct } from '../utils/classes'

export default function ResearchComparison({ record }) {
  const [candidate, setCandidate] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => {
    const ctrl = new AbortController()
    api.get('/research/ensemble/' + record.id, { signal: ctrl.signal, timeout: 120000 })
      .then(({ data }) => { if (!ctrl.signal.aborted) setCandidate(data) })
      .catch(e => { if (!ctrl.signal.aborted) setError(e.response?.status === 422
        ? 'This comparison requires a dermoscopic image.' : 'Research comparison unavailable. Check access and model configuration.') })
    return () => ctrl.abort()
  }, [record.id])
  const title = k => CLASS_META[k]?.name || k
  const byScore = [...CLASSES].sort((a,b) => (candidate?.scores[b] || 0) - (candidate?.scores[a] || 0))
  const old = record.predicted_class
  const next = candidate?.candidate_class
  return <main className="min-h-screen bg-slate-100 px-4 py-8 text-slate-800" style={{colorScheme:'light'}}>
    <article className="mx-auto max-w-5xl rounded-2xl bg-white p-6 shadow-sm sm:p-9">
      <header className="flex items-center justify-between border-b border-slate-200 pb-5">
        <div className="flex items-center gap-3"><LogoMark className="h-10 w-10" /><strong className="text-xl">SkinFair</strong></div>
        <Link to={'/report/' + record.id} className="text-sm font-semibold text-teal-700">View saved report →</Link>
      </header>
      <h1 className="mt-6 text-2xl font-bold">Model comparison</h1>
      <p className="mt-1 text-sm text-slate-500">Same saved photo · Research only · The original report is unchanged</p>
      {!candidate ? <p role="status" className="my-10">{error || 'Running both research models…'}</p> :
        <div data-testid="research-result">
          <section className="mt-6 grid gap-5 sm:grid-cols-3">
            <img className="aspect-[4/3] w-full rounded-xl bg-slate-100 object-contain" src={mediaUrl(record.image_url)} alt="Saved dermoscopy" />
            {[[old,'Current model','Saved analysis',record.all_class_scores],[next,'New ensemble','DINOv2 + ConvNeXt',candidate.scores]].map(([k,label,detail,scores],i) =>
              <div key={label} className={'rounded-xl p-5 '+(i ? 'bg-teal-50' : 'bg-slate-100')}>
                <h2 className="text-sm font-semibold">{label}</h2>
                <p className="text-xs text-slate-500">{detail}</p>
                <p className="mt-6 text-xl font-bold">{title(k)}</p>
                <p className="mt-1 text-sm">Model score {pct(scores[k],2)}</p>
                {i===1 && next !== byScore[0] && <p className="mt-2 text-xs">Melanoma threshold applied</p>}
              </div>)}
          </section>
          <div className="my-5 rounded-xl bg-amber-50 p-4 text-sm text-amber-950" role="status">
            <strong>{old===next ? 'Models agree. Clinical review is still required.' : 'Models disagree. Clinical review is required.'}</strong>
            <p className="mt-1">These scores are not diagnoses or measures of accuracy. The research rule flags melanoma at a score of {pct(candidate.threshold,2)} or higher.</p>
          </div>
          <table className="w-full text-left text-sm tabular-nums">
            <thead><tr className="text-xs text-slate-500"><th className="pb-2">Class</th><th>Current score</th><th>New score</th></tr></thead>
            <tbody>{byScore.map(k=><tr key={k} className="border-t border-slate-100">
              <td className="py-2 font-medium">{title(k)}</td>
              {[record.all_class_scores[k],candidate.scores[k]].map((v,i)=><td key={i} className="w-1/3 pr-3">
                <div className="flex items-center gap-3"><div className="hidden h-2 flex-1 overflow-hidden rounded bg-slate-100 sm:block"><div className={'h-full rounded '+(i?'bg-teal-600':'bg-slate-500')} style={{width:pct(v)}} /></div><span className="w-16 text-right">{pct(v,2)}</span></div>
              </td>)}
            </tr>)}</tbody>
          </table>
        </div>}
    </article>
  </main>
}
