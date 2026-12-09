import { useEffect, useState } from 'react'
import { Images } from 'lucide-react'
import { Card, CardHeader } from './ui'
import { mediaUrl, predictApi } from '../utils/api'

/** The 3 labelled reference pictures that look most like this photo (closest CLIP embeddings), with their label. */
export default function SimilarCases({ r, kind }) {
  const [list, setList] = useState(r?.similar || null)
  useEffect(() => {
    if (r?.similar) { setList(r.similar); return }
    if (!r?.image_url || !/^\/static\/uploads\/[0-9a-f]{32}\.jpg$/.test(r.image_url)) return
    let on = true
    predictApi.similar(r.image_url, kind).then((x) => { if (on) setList(x) }).catch(() => { if (on) setList([]) })
    return () => { on = false }
  }, [r?.image_url, r?.similar, kind])
  if (!list?.length) return null
  return (
    <Card data-testid="similar-cases">
      <CardHeader icon={Images} title="Similar cases" subtitle="The labelled reference pictures that look most like your photo. A look-alike is not a diagnosis." />
      <div className="grid grid-cols-3 gap-3 p-5">
        {list.map((s) => (
          <figure key={s.url} className="min-w-0">
            <img src={mediaUrl(s.url)} alt={s.label} className="aspect-square w-full rounded-xl object-cover ring-1 ring-line" />
            <figcaption className="mt-1.5">
              <p className="truncate text-xs font-bold text-ink" title={s.label}>{s.label}</p>
              <p className="truncate text-[11px] text-muted" title={s.caption}>{s.caption}</p>
              <p className="text-[11px] font-semibold text-accent">{Math.round(Math.max(0, s.similarity) * 100)}% alike</p>
            </figcaption>
          </figure>
        ))}
      </div>
      <p className="px-5 pb-4 text-[11px] text-muted">Pictures: {[...new Set(list.map((s) => s.credit))].join(' · ')}</p>
    </Card>
  )
}
