import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { BookOpen, Download, Images, Info, Loader2, Search, Settings2, Sparkles, Wand2 } from 'lucide-react'
import { Button, Card, CardHeader, ClassBadge, EmptyState, ErrorAlert, PageHeader, Skeleton } from '../components/ui'
import useAsync from '../hooks/useAsync'
import { errorMessage, generateApi, mediaUrl } from '../utils/api'
import { CLASS_META, CLASSES, fmtDate } from '../utils/classes'
import { ALL_DISEASE_SUGGESTIONS, CONDITIONS, URGENCY, matchDisease } from '../utils/conditions'
import FindCareCTA from '../components/FindCareCTA'

export default function Generator() {
  const [params] = useSearchParams()
  const [cls, setCls] = useState(CLASSES.includes(params.get('class')) ? params.get('class') : 'mel')
  const [count, setCount] = useState(8)
  const [guidance, setGuidance] = useState(2)
  const [steps, setSteps] = useState(50)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [batch, setBatch] = useState(null)
  const recent = useAsync(() => generateApi.recent({ limit: 24 }), [])
  const [disease, setDisease] = useState('')
  const [lookup, setLookup] = useState(null)

  const run = async (clsOverride) => {
    const label = typeof clsOverride === 'string' ? clsOverride : cls
    setBusy(true)
    setError('')
    try {
      const r = await generateApi.generate({ class_label: label, num_images: count, guidance, steps })
      setBatch(r)
      recent.reload()
    } catch (e) { setError(errorMessage(e)) } finally { setBusy(false) }
  }

  const fromName = (e) => {
    e.preventDefault()
    const m = matchDisease(disease)
    if (!m) return
    setLookup({ ...m, query: disease.trim() })
    if (m.type === 'generate') { setCls(m.cls); run(m.cls) }
  }

  const meta = CLASS_META[cls]
  const cond = lookup?.type === 'condition' ? CONDITIONS[lookup.name] : null
  return (
    <div className="animate-fadein">
      <PageHeader eyebrow="Research" title="Synthetic image generator" subtitle="Class-conditional diffusion model (DDPM + DDIM sampling, classifier-free guidance)." />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,340px)_minmax(0,1fr)]">
        <Card className="h-fit lg:sticky lg:top-2">
          <CardHeader icon={Settings2} title="Generation settings" />
          <div className="space-y-5 p-5">
            <form onSubmit={fromName} className="rounded-xl bg-accent-soft/60 p-3 ring-1 ring-inset ring-line">
              <span className="label">Type a disease name</span>
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
                <input list="disease-names" value={disease} onChange={(e) => setDisease(e.target.value)} placeholder="e.g. melanoma, mole, cherry angioma…" className="input pl-9" />
                <datalist id="disease-names">{ALL_DISEASE_SUGGESTIONS.map((d) => <option key={d} value={d} />)}</datalist>
              </div>
              <Button type="submit" size="sm" className="mt-2 w-full" disabled={busy || disease.trim().length < 2}><Wand2 className="h-3.5 w-3.5" /> Generate from name</Button>
            </form>
            <label className="block">
              <span className="mb-1.5 block text-sm font-medium text-ink2">Lesion class</span>
              <select value={cls} onChange={(e) => setCls(e.target.value)}
                className="block w-full input">
                {CLASSES.map((c) => <option key={c} value={c}>{c} — {CLASS_META[c].full}</option>)}
              </select>
              <p className="mt-2 flex gap-2 text-xs text-muted"><span className="mt-1 h-2 w-2 flex-none rounded-full" style={{ background: meta.color }} />{meta.blurb}</p>
            </label>
            <label className="block">
              <span className="mb-1.5 flex justify-between text-sm font-medium text-ink2">Number of images <span className="tabular-nums text-accent">{count}</span></span>
              <input type="range" min={1} max={16} value={count} onChange={(e) => setCount(+e.target.value)} className="w-full accent-brand-600" />
            </label>
            <label className="block">
              <span className="mb-1.5 flex justify-between text-sm font-medium text-ink2">Guidance scale <span className="tabular-nums text-accent">{guidance.toFixed(1)}</span></span>
              <input type="range" min={0} max={5} step={0.5} value={guidance} onChange={(e) => setGuidance(+e.target.value)} className="w-full accent-brand-600" />
              <span className="mt-1 block text-xs text-muted">Higher = more class-typical, lower = more diverse</span>
            </label>
            <label className="block">
              <span className="mb-1.5 flex justify-between text-sm font-medium text-ink2">Sampling steps <span className="tabular-nums text-accent">{steps}</span></span>
              <input type="range" min={10} max={100} step={10} value={steps} onChange={(e) => setSteps(+e.target.value)} className="w-full accent-brand-600" />
            </label>
            <Button className="w-full" onClick={() => run()} disabled={busy}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Wand2 className="h-4 w-4" />} {busy ? 'Denoising…' : 'Generate'}
            </Button>
            <div className="flex gap-2 rounded-lg bg-subtle p-3 text-xs text-muted">
              <Info className="h-4 w-4 flex-none text-brand-600" /> Synthetic images are for dataset balancing and training — never for diagnosis.
            </div>
          </div>
        </Card>

        <div className="space-y-6">
          {error && <ErrorAlert message={error} onRetry={run} />}
          {lookup?.type === 'generate' && (
            <div className="flex items-center gap-2 rounded-xl bg-subtle px-4 py-3 text-sm text-ink2"><Sparkles className="h-4 w-4 text-accent" /> “{lookup.query}” → generating <b className="text-ink">{CLASS_META[lookup.cls].full}</b> images</div>
          )}
          {lookup?.type === 'condition' && cond && (
            <Card className="p-5">
              <p className="text-xs font-semibold uppercase tracking-wider text-muted">“{lookup.query}”</p>
              <h3 className="mt-1 text-lg font-bold text-ink">{lookup.name}</h3>
              <p className="mt-1 text-sm text-ink2">{cond.text}</p>
              <p className="mt-2 text-xs text-muted">Urgency: <span className="font-semibold">{URGENCY[cond.urgency].label}</span></p>
              <div className="mt-3 rounded-lg bg-subtle p-3 text-xs text-muted">The diffusion model was trained on dermoscopic images of 7 lesion types (melanoma, nevi, BCC, actinic keratosis, benign keratosis, dermatofibroma and vascular lesions), so it can&apos;t draw this condition. Use the medical reference below to see real clinical photos.</div>
              <div className="mt-3 flex flex-wrap gap-2">
                <a href={`https://dermnetnz.org/search?q=${encodeURIComponent(lookup.query)}`} target="_blank" rel="noreferrer"><Button variant="secondary" size="sm"><BookOpen className="h-3.5 w-3.5" /> DermNet reference images</Button></a>
                <a href={`https://www.google.com/search?tbm=isch&q=${encodeURIComponent(`${lookup.query} skin condition`)}`} target="_blank" rel="noreferrer"><Button variant="ghost" size="sm">Image search</Button></a>
              </div>
              {cond.urgency !== 'low' && <div className="mt-4"><FindCareCTA urgency={cond.urgency} reason={`Possible ${lookup.name}`} /></div>}
            </Card>
          )}
          {lookup?.type === 'unknown' && (
            <div className="flex gap-2 rounded-xl bg-amber-50 p-4 text-sm text-amber-900 ring-1 ring-amber-200 dark:bg-amber-500/10 dark:text-amber-200 dark:ring-amber-500/20">
              <Info className="mt-0.5 h-4 w-4 flex-none" /> “{lookup.query}” wasn&apos;t recognised. Try a name from the suggestions, such as melanoma, mole, cherry angioma or basal cell carcinoma.
            </div>
          )}
          <Card>
            <CardHeader icon={Sparkles} title={batch ? `Generated ${batch.images.length} × ${CLASS_META[batch.class_label].name}` : 'Results'}
              subtitle={batch ? `${(batch.elapsed_ms / 1000).toFixed(1)} s · ${batch.model_version} · native ${batch.resolution}px` : 'Choose a class and press Generate'} />
            <div className="p-5">
              {busy ? (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">{[...Array(count)].map((_, i) => <Skeleton key={i} className="aspect-square" />)}</div>
              ) : batch ? (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  {batch.images.map((im) => (
                    <a key={im.id} href={mediaUrl(im.url)} download className="group relative overflow-hidden rounded-xl ring-1 ring-line">
                      <img src={mediaUrl(im.url)} alt="" className="aspect-square w-full object-cover transition-transform duration-300 group-hover:scale-105" />
                      <span className="absolute bottom-2 right-2 rounded-md bg-surface/90 p-1 text-ink2 opacity-0 shadow transition group-hover:opacity-100"><Download className="h-3.5 w-3.5" /></span>
                    </a>
                  ))}
                </div>
              ) : (
                <EmptyState icon={Wand2} title="Nothing generated yet" text="The diffusion model starts from pure noise and denoises it into a lesion of the selected class." />
              )}
            </div>
          </Card>

          <Card>
            <CardHeader icon={Sparkles} title="Model samples by class" subtitle="Fixed-seed DDPM samples from the final checkpoint · rows: akiec, bcc, bkl, df, mel, nv, vasc" />
            <div className="p-5"><img src={mediaUrl('/static/results/diffusion_samples_grid.png')} alt="DDPM samples per class" className="mx-auto w-full max-w-xs rounded-xl ring-1 ring-line [image-rendering:pixelated]" loading="lazy" /></div>
          </Card>

          <Card>
            <CardHeader icon={Images} title="Recently generated" subtitle="Across all users" />
            <div className="p-5">
              {recent.loading && !recent.data ? <div className="grid grid-cols-4 gap-2 sm:grid-cols-8">{[...Array(8)].map((_, i) => <Skeleton key={i} className="aspect-square" />)}</div>
                : recent.data?.length ? (
                  <div className="grid grid-cols-4 gap-2 sm:grid-cols-6 xl:grid-cols-8">
                    {recent.data.map((im) => (
                      <div key={im.id} className="group relative" title={`${im.class_label} · ${fmtDate(im.created_at)}`}>
                        <img src={mediaUrl(im.url)} alt="" loading="lazy" className="aspect-square w-full rounded-lg object-cover ring-1 ring-line" />
                        <div className="absolute left-1 top-1 opacity-0 transition group-hover:opacity-100"><ClassBadge cls={im.class_label} /></div>
                      </div>
                    ))}
                  </div>
                ) : <p className="text-sm text-muted">No images generated yet.</p>}
            </div>
          </Card>
        </div>
      </div>
    </div>
  )
}
