import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ExternalLink, Image as ImageIcon, Loader2, Search, X } from 'lucide-react'
import { conditionsApi, errorMessage, mediaUrl } from '../utils/api'
import { Card, CardHeader, EmptyState, Skeleton } from './ui'

/** Full-size viewer with credit and licence. */
function Viewer({ img, onClose }) {
  useEffect(() => {
    const k = (e) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [onClose])
  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/80 p-4" onClick={onClose} role="dialog" aria-modal="true" aria-label={img.caption}>
      <button className="absolute right-4 top-4 rounded-full bg-white/10 p-2 text-white hover:bg-white/20" aria-label="Close"><X className="h-6 w-6" /></button>
      <figure className="max-h-full max-w-3xl" onClick={(e) => e.stopPropagation()}>
        <img src={mediaUrl(img.url)} alt={img.caption} referrerPolicy="no-referrer" onError={(e) => { if (img.direct && e.currentTarget.src !== img.direct) e.currentTarget.src = img.direct }} className="max-h-[78vh] w-auto rounded-2xl bg-black object-contain" />
        <figcaption className="mt-3 text-center text-sm text-white">
          <p className="font-semibold">{img.caption}</p>
          <p className="mt-1 text-xs text-white/70">{img.source} · {img.credit} · {img.license}
            {img.page && <> · <a href={img.page} target="_blank" rel="noreferrer" className="underline">source page</a></>}</p>
        </figcaption>
      </figure>
    </div>
  )
}

export function ImageGrid({ images, onOpen }) {
  const [bad, setBad] = useState(() => new Set())
  const [direct, setDirect] = useState(() => new Set())   // the server could not fetch it: load it straight from Wikimedia
  const failed = (img) => (img.direct && !direct.has(img.url) ? setDirect((d) => new Set(d).add(img.url)) : setBad((b) => new Set(b).add(img.url)))
  const shown = images.filter((img) => !bad.has(img.url))
  if (!shown.length) return <p className="rounded-xl bg-subtle p-3 text-xs text-muted">These pictures could not be loaded right now.</p>
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
      {shown.map((img) => (
        <button key={img.url} onClick={() => onOpen(img)} className="group overflow-hidden rounded-2xl bg-subtle text-left ring-1 ring-line focus-visible:ring-2 focus-visible:ring-brand-500">
          <img src={direct.has(img.url) ? img.direct : mediaUrl(img.url)} alt={img.caption} loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => failed(img)} className="aspect-square w-full object-cover transition group-hover:scale-105" />
          <p className="truncate px-2 py-1.5 text-[11px] font-medium text-ink2" title={img.caption}>{img.caption}</p>
        </button>
      ))}
    </div>
  )
}

/** Pictures on a condition page: the built-in gallery plus a live search for more. */
export function ConditionGallery({ slug, name }) {
  const [data, setData] = useState(null)
  const [live, setLive] = useState(null)
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState(null)
  useEffect(() => { conditionsApi.images(slug).then(setData).catch(() => setData({ images: [] })) }, [slug])
  const more = async () => {
    setBusy(true)
    try { const r = await conditionsApi.imageSearch(data?.search_terms?.[0] || name); setLive(r) } catch (e) { setLive({ live: [], live_error: errorMessage(e) }) } finally { setBusy(false) }
  }
  return (
    <Card>
      <CardHeader icon={ImageIcon} title="What it looks like" subtitle="Real pictures from dermatology datasets. Appearance varies; only a doctor can diagnose."
        action={<button onClick={more} disabled={busy} className="inline-flex items-center gap-1.5 rounded-full bg-accent-soft px-3.5 py-2 text-xs font-bold text-accent hover:bg-brand-100 disabled:opacity-60 dark:hover:bg-brand-900">{busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Search className="h-3.5 w-3.5" />} More pictures online</button>} />
      <div className="space-y-5 p-5">
        {!data ? <Skeleton className="h-40" /> : data.images.length ? <ImageGrid images={data.images} onOpen={setOpen} />
          : <p className="text-sm text-muted">No built-in pictures for this condition yet. Use “More pictures online”.</p>}
        {live && (live.live?.length ? <div><p className="mb-2 text-xs font-bold uppercase tracking-wide text-muted">From Wikimedia Commons</p><ImageGrid images={live.live} onOpen={setOpen} /></div>
          : <p className="text-sm text-muted">{live.live_error || 'No online pictures found.'}</p>)}
        <p className="text-xs text-muted">Built-in pictures: HAM10000 (dermoscopy, CC BY-NC 4.0) and Fitzpatrick17k (clinical photos, CC BY-NC-SA 3.0). Click a picture for its credit.</p>
      </div>
      {open && <Viewer img={open} onClose={() => setOpen(null)} />}
    </Card>
  )
}

/** Library page: type a disease name and see pictures. */
export function DiseasePictureSearch() {
  const [q, setQ] = useState('')
  const [res, setRes] = useState(null)
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState(null)
  const run = async (e) => {
    e.preventDefault()
    if (q.trim().length < 2) return
    setBusy(true)
    try { setRes(await conditionsApi.imageSearch(q.trim())) } catch (err) { setRes({ offline: [], live: [], live_error: errorMessage(err) }) } finally { setBusy(false) }
  }
  return (
    <Card>
      <CardHeader icon={ImageIcon} title="Disease pictures" subtitle="Type a disease name to see what it looks like (built-in pictures work offline; more are fetched online)" />
      <div className="space-y-5 p-5">
        <form onSubmit={run} className="flex gap-2">
          <div className="relative flex-1"><Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
            <input className="input h-12 pl-10 text-base" placeholder="e.g. psoriasis, vitiligo, melanoma, ringworm, hives…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Disease name" /></div>
          <button type="submit" disabled={busy || q.trim().length < 2} className="inline-flex h-12 items-center gap-2 rounded-full bg-brand-600 px-5 text-sm font-bold text-white hover:bg-brand-700 disabled:opacity-50">{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />} Show pictures</button>
        </form>
        {res && (
          <div className="space-y-6">
            {res.offline.map((o) => (
              <div key={o.slug}>
                <p className="mb-2 flex items-center justify-between text-sm font-bold text-ink">{o.condition}<Link to={`/library/${o.slug}`} className="text-xs font-semibold text-accent hover:underline">Read about it →</Link></p>
                <ImageGrid images={o.images} onOpen={setOpen} />
              </div>
            ))}
            {res.live.length > 0 && <div><p className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-muted"><ExternalLink className="h-3.5 w-3.5" /> From Wikimedia Commons</p><ImageGrid images={res.live} onOpen={setOpen} /></div>}
            {res.live_error && <p className="text-sm text-muted">{res.live_error}</p>}
            {!res.offline.length && !res.live.length && <EmptyState icon={ImageIcon} title="No pictures found" text="Try another name, e.g. the common name of the condition." />}
          </div>
        )}
      </div>
      {open && <Viewer img={open} onClose={() => setOpen(null)} />}
    </Card>
  )
}
