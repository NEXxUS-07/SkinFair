import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowDownToLine, CheckCircle2, FileJson, GitCompareArrows, History, Library, Link2, Loader2, Puzzle, RotateCcw, Sparkles, Trash2, Trophy, UploadCloud } from 'lucide-react'
import { Badge, Button, Card, CardHeader, ErrorAlert, Segmented, Skeleton } from '../../components/ui'
import { useToast } from '../../context/ToastContext'
import { errorMessage, pluginApi } from '../../utils/api'
import { fmtDate } from '../../utils/classes'

const EXAMPLE = `{
  "name": "Acne grader",
  "version": "1.0",
  "description": "Grades acne from a face photo",
  "labels": ["mild", "moderate", "severe"],
  "input_size": 224,
  "mean": [0.485, 0.456, 0.406],
  "std": [0.229, 0.224, 0.225],
  "output": "softmax",
  "applies_to": ["clinical"],
  "credit": "Who made it, licence"
}`
const KIND = { dermoscopic: 'Dermoscopic', clinical: 'Skin photos', scalp: 'Scalp', wound: 'Wounds' }
const pct = (v) => (v == null ? '–' : `${(v * 100).toFixed(1)}%`)

function Metrics({ m }) {
  if (!m) return null
  return (
    <div className="mt-2 flex flex-wrap gap-1.5 text-[11px]">
      <Badge tone="accent">Balanced accuracy {pct(m.balanced_accuracy)}</Badge>
      <Badge>Accuracy {pct(m.accuracy)}</Badge>
      {m.melanoma_recall != null && <Badge tone="amber">Melanoma found {pct(m.melanoma_recall)}</Badge>}
      {m.n && <span className="self-center text-muted">on {m.n.toLocaleString()} test photos</span>}
    </div>
  )
}

/** Browse the catalogues (built-in and added URLs) and install a model or a newer version. */
function Catalogue({ onInstalled }) {
  const toast = useToast()
  const [cat, setCat] = useState(null)
  const [err, setErr] = useState('')
  const [url, setUrl] = useState('')
  const [busy, setBusy] = useState('')
  const load = () => pluginApi.catalog().then((c) => { setCat(c); setErr('') }).catch((e) => setErr(errorMessage(e)))
  useEffect(() => { load() }, [])
  const install = async (e) => {
    setBusy(e.key)
    try {
      await pluginApi.install(e.source, e.key)
      toast.success('Installed', `${e.name} v${e.version}. Choose "Use this version" to switch it on.`)
      load(); onInstalled()
    } catch (x) { toast.error('Not installed', errorMessage(x)) } finally { setBusy('') }
  }
  const add = async (ev) => {
    ev.preventDefault()
    try { await pluginApi.addSource(url.trim()); setUrl(''); load() } catch (x) { toast.error('Not added', errorMessage(x)) }
  }
  const drop = async (u) => { try { await pluginApi.removeSource(u); load() } catch (x) { toast.error('Not removed', errorMessage(x)) } }
  return (
    <Card data-testid="plugin-catalogue">
      <CardHeader icon={Library} title="Model catalogue" subtitle="Browse models, see how well each did on held-out test photos, and install. Downloads are checked against the catalogue's checksum." />
      <div className="space-y-4 p-5">
        {err && <ErrorAlert>{err}</ErrorAlert>}
        {!cat && !err && <Skeleton className="h-24" />}
        <div className="grid gap-3 md:grid-cols-2">
          {(cat?.entries || []).map((e) => (
            <div key={`${e.source}:${e.key}`} className="chk-in flex flex-col rounded-2xl p-4 ring-1 ring-line" data-testid="catalogue-entry">
              <div className="flex items-start justify-between gap-2">
                <p className="font-bold text-ink">{e.name} <span className="text-xs font-semibold text-muted">v{e.version}</span></p>
                {e.installed ? <Badge tone="green"><CheckCircle2 className="h-3 w-3" />Installed</Badge> : e.update ? <Badge tone="amber"><Sparkles className="h-3 w-3" />Newer version</Badge> : null}
              </div>
              {e.description && <p className="mt-1 text-sm text-muted">{e.description}</p>}
              <p className="mt-1 text-[11px] text-muted">{e.labels.length} labels · {(e.applies_to || []).map((k) => KIND[k] || k).join(', ')} · {e.size_mb} MB · {e.source === 'builtin' ? 'built-in catalogue' : e.source}</p>
              <Metrics m={e.metrics} />
              <div className="mt-auto pt-3">
                <Button size="sm" variant={e.installed ? 'secondary' : 'primary'} disabled={e.installed || !!busy} onClick={() => install(e)} data-testid="catalogue-install">
                  {busy === e.key ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowDownToLine className="h-4 w-4" />} {e.installed ? 'Installed' : 'Install'}
                </Button>
              </div>
            </div>
          ))}
        </div>
        <div className="rounded-2xl bg-subtle p-4">
          <p className="mb-2 flex items-center gap-1.5 text-sm font-bold text-ink"><Link2 className="h-4 w-4" /> Catalogues</p>
          <ul className="mb-3 space-y-1 text-sm">
            {(cat?.sources || []).map((s) => (
              <li key={s.url} className="flex flex-wrap items-center gap-2">
                <span className={`h-2 w-2 rounded-full ${s.ok ? 'bg-emerald-500' : 'bg-red-500'}`} />
                <span className="min-w-0 truncate text-ink2">{s.builtin ? 'Built-in catalogue' : s.store ? 'SkinFair online store' : s.url}</span>
                <span className="text-xs text-muted">{s.ok ? `${s.count} models` : s.error}</span>
                {!s.builtin && !s.store && <button type="button" onClick={() => drop(s.url)} className="text-xs font-semibold text-red-600">remove</button>}
              </li>
            ))}
          </ul>
          <form onSubmit={add} className="flex flex-wrap gap-2">
            <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://example.org/skinfair-catalogue.json" className="input min-w-0 flex-1" data-testid="catalogue-url" />
            <Button type="submit" variant="secondary" disabled={!url.startsWith('https://')}>Add catalogue</Button>
          </form>
          <p className="mt-2 text-[11px] text-muted">A catalogue is a JSON file with "entries": each a manifest plus "key", "url" (https) and "sha256" of the ONNX file.</p>
        </div>
      </div>
    </Card>
  )
}

/** Installed models with all their versions: use one, roll back to an older one, compare, delete. */
function Versions({ groups, reload }) {
  const toast = useToast()
  const [pick, setPick] = useState([])
  const [zip, setZip] = useState(null)
  const [res, setRes] = useState(null)
  const [busy, setBusy] = useState(false)
  const all = useMemo(() => (groups || []).flatMap((g) => g.versions.map((v) => ({ ...v, name: g.name }))), [groups])
  const use = async (v, g) => {
    try {
      const r = await pluginApi.use(v.id)
      toast.success(`Using ${g.name} v${v.version}`, r.previous_version ? `Was v${r.previous_version}` : 'Switched on')
      reload()
    } catch (e) { toast.error('Not changed', errorMessage(e)) }
  }
  const off = async (v) => { try { await pluginApi.setEnabled(v.id, false); reload() } catch (e) { toast.error('Not saved', errorMessage(e)) } }
  const remove = async (v, g) => {
    if (!window.confirm(`Delete ${g.name} v${v.version}?`)) return
    try { await pluginApi.remove(v.id); reload() } catch (e) { toast.error('Not deleted', errorMessage(e)) }
  }
  const toggle = (id) => setPick((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id].slice(-8)))
  const compare = async () => {
    setBusy(true); setRes(null)
    try { setRes(await pluginApi.compare(pick, zip || undefined)); reload() } catch (e) { toast.error('Not compared', errorMessage(e)) } finally { setBusy(false) }
  }
  const best = res && all.find((v) => v.id === res.best)
  return (
    <Card data-testid="plugin-versions">
      <CardHeader icon={History} title="Installed models and versions" subtitle="One version of a model is used at a time. Roll back by choosing an older version. Tick versions to compare them." />
      <div className="space-y-4 p-5">
        {groups?.length === 0 && <p className="text-sm text-muted">No models installed yet. Install one from the catalogue or add your own below.</p>}
        {(groups || []).map((g) => (
          <div key={g.name} className="rounded-2xl ring-1 ring-line" data-testid="plugin-row">
            <p className="flex items-center gap-2 border-b border-line px-4 py-3 font-bold text-ink"><Puzzle className="h-4 w-4 text-accent" />{g.name}
              {g.active ? <Badge tone="green">In use: v{g.versions.find((v) => v.id === g.active)?.version}</Badge> : <Badge>Off</Badge>}</p>
            <ul className="divide-y divide-line">
              {g.versions.map((v, i) => (
                <li key={v.id} className="flex flex-wrap items-center gap-3 px-4 py-3" data-testid="plugin-version">
                  <input type="checkbox" checked={pick.includes(v.id)} onChange={() => toggle(v.id)} aria-label={`Compare v${v.version}`} className="h-4 w-4 accent-brand-600" />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-ink">v{v.version || '?'} {i === 0 && <span className="text-[11px] font-normal text-muted">newest</span>} {v.enabled && <Badge tone="green">in use</Badge>}</p>
                    <p className="text-[11px] text-muted">{v.installed_at ? `installed ${fmtDate(v.installed_at)}` : ''} · {v.source || 'upload'} · {v.size_mb} MB{v.uploaded_by ? ` · by ${v.uploaded_by}` : ''}</p>
                    {v.compare && <p className="text-[11px] text-muted">Last compare: balanced accuracy {pct(v.compare.balanced_accuracy)} on {v.compare.photos} photos ({v.compare.testset})</p>}
                  </div>
                  {v.enabled
                    ? <Button size="sm" variant="secondary" onClick={() => off(v)}>Switch off</Button>
                    : <Button size="sm" onClick={() => use(v, g)} data-testid="plugin-use">{g.active ? <RotateCcw className="h-4 w-4" /> : <CheckCircle2 className="h-4 w-4" />} {g.active ? 'Use this version' : 'Use'}</Button>}
                  <Button size="sm" variant="ghost" onClick={() => remove(v, g)} aria-label={`Delete v${v.version}`}><Trash2 className="h-4 w-4" /></Button>
                </li>
              ))}
            </ul>
          </div>
        ))}
        {all.length > 0 && (
          <div className="rounded-2xl bg-subtle p-4" data-testid="plugin-compare">
            <p className="mb-2 flex items-center gap-1.5 text-sm font-bold text-ink"><GitCompareArrows className="h-4 w-4" /> Compare {pick.length ? `${pick.length} chosen` : 'versions'}</p>
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <Segmented value={zip ? 'zip' : 'builtin'} onChange={(v) => v === 'builtin' && setZip(null)} options={[['builtin', 'Built-in test photos'], ['zip', zip ? zip.name : 'My test photos (.zip)']]} />
              <label className="cursor-pointer text-xs font-semibold text-accent">choose a zip<input type="file" accept=".zip" className="hidden" onChange={(e) => setZip(e.target.files?.[0] || null)} /></label>
              <Button size="sm" onClick={compare} disabled={pick.length < 1 || busy} data-testid="plugin-compare-run">{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <GitCompareArrows className="h-4 w-4" />} Compare</Button>
            </div>
            <p className="mt-2 text-[11px] text-muted">Zip: one folder per label, named like the model's labels (e.g. mel/photo1.jpg). The built-in set has 20 held-out HAM10000 photos per lesion type.</p>
            {res && (
              <div className="chk-in mt-3 overflow-x-auto" data-testid="plugin-compare-result">
                <table className="w-full text-left text-sm">
                  <thead className="text-[11px] uppercase tracking-wide text-muted"><tr><th className="py-1 pr-3">Model</th><th className="pr-3">Balanced acc.</th><th className="pr-3">Accuracy</th><th className="pr-3">Photos</th><th>ms/photo</th></tr></thead>
                  <tbody>
                    {res.results.map((r) => (
                      <tr key={r.id} className={r.id === res.best ? 'font-bold text-ink' : 'text-ink2'}>
                        <td className="py-1.5 pr-3">{r.id === res.best && <Trophy className="mr-1 inline h-3.5 w-3.5 text-amber-500" />}{r.name} v{r.version}</td>
                        {r.error ? <td colSpan={4} className="text-xs text-red-600">{r.error}</td> : <><td className="pr-3">{pct(r.balanced_accuracy)}</td><td className="pr-3">{pct(r.accuracy)}</td><td className="pr-3">{r.photos}</td><td>{r.ms_per_photo}</td></>}
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="mt-2 text-[11px] text-muted">{res.note}</p>
                {best && !best.enabled && (
                  <Button size="sm" className="mt-2" onClick={() => use(best, { name: best.name })} data-testid="plugin-use-best"><Trophy className="h-4 w-4" /> Use the better one: {best.name} v{best.version}</Button>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </Card>
  )
}

/** Super admin: the model marketplace. Browse and install, keep versions, roll back, compare, or add your own ONNX
 *  model. Models run only as advisory "Extra models" on matching results; no code is ever uploaded. */
export default function Plugins() {
  const toast = useToast()
  const [groups, setGroups] = useState(null)
  const [err, setErr] = useState('')
  const [file, setFile] = useState(null)
  const [manifest, setManifest] = useState(EXAMPLE)
  const [busy, setBusy] = useState(false)
  const input = useRef(null)
  const load = () => pluginApi.versions().then((x) => { setGroups(x); setErr('') }).catch((e) => setErr(errorMessage(e)))
  useEffect(() => { load() }, [])

  const upload = async (e) => {
    e.preventDefault()
    if (!file) return toast.error('Choose a model', 'An .onnx file')
    setBusy(true)
    try {
      const p = await pluginApi.upload(file, manifest)
      toast.success('Model added', `${p.name} works. Choose "Use" to switch it on.`)
      setFile(null); if (input.current) input.current.value = ''
      load()
    } catch (e2) { toast.error('Not added', errorMessage(e2)) } finally { setBusy(false) }
  }

  return (
    <div className="space-y-5" data-testid="plugins-page">
      {err && <ErrorAlert>{err}</ErrorAlert>}
      {!groups && !err ? <Skeleton className="h-24" /> : <Versions groups={groups} reload={load} />}
      <Catalogue onInstalled={load} />
      <Card>
        <CardHeader icon={UploadCloud} title="Add your own model" subtitle="ONNX image classifier + manifest. Only the model graph is uploaded; no code runs. Up to 400 MB. A new upload with the same name becomes a new version." />
        <form onSubmit={upload} className="grid gap-4 p-5 md:grid-cols-2">
          <div className="space-y-3">
            <label className="block text-sm font-semibold text-ink">Model file (.onnx)
              <input ref={input} type="file" accept=".onnx" onChange={(e) => setFile(e.target.files?.[0] || null)} className="mt-1 block w-full text-sm text-muted file:mr-3 file:rounded-lg file:border-0 file:bg-subtle file:px-3 file:py-1.5 file:font-semibold file:text-ink" data-testid="plugin-file" />
            </label>
            <ul className="space-y-1 text-xs text-muted">
              <li>• Input: one RGB image, NCHW (or NHWC), float32, resized to <code>input_size</code> and normalised with <code>mean</code>/<code>std</code>.</li>
              <li>• Output: one score per label; <code>output</code> says if they are logits (softmax / sigmoid) or probabilities.</li>
              <li>• <code>applies_to</code>: dermoscopic, clinical, scalp, wound.</li>
              <li>• It is tested on upload and starts switched off.</li>
            </ul>
            <Button type="submit" disabled={busy}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <UploadCloud className="h-4 w-4" />} Check and add</Button>
          </div>
          <label className="block text-sm font-semibold text-ink"><span className="flex items-center gap-1.5"><FileJson className="h-4 w-4" /> Manifest</span>
            <textarea value={manifest} onChange={(e) => setManifest(e.target.value)} rows={13} spellCheck={false} className="mt-1 w-full rounded-xl border border-line bg-surface p-3 font-mono text-xs text-ink" data-testid="plugin-manifest" />
          </label>
        </form>
      </Card>
    </div>
  )
}

