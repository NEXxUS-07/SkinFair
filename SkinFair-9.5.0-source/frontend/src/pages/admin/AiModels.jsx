import { useEffect, useState } from 'react'
import { BrainCircuit, CheckCircle2, CircleSlash, Download, ExternalLink, KeyRound, Link2, Loader2, Plus, Trash2 } from 'lucide-react'
import { Button, Card, CardHeader, ErrorAlert, Modal, Skeleton, Switch } from '../../components/ui'
import { useToast } from '../../context/ToastContext'
import api, { errorMessage } from '../../utils/api'

const Dot = ({ on, label }) => (
  <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold ${on ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300' : 'bg-subtle text-muted'}`}>
    {on ? <CheckCircle2 className="h-3 w-3" /> : <CircleSlash className="h-3 w-3" />}{label}
  </span>
)

/** Super admin: every AI model, switches for the optional ones, and extra image-and-text models added by link. */
export default function AiModels() {
  const toast = useToast()
  const [d, setD] = useState(null)
  const [err, setErr] = useState('')
  const [adding, setAdding] = useState(false)
  const [form, setForm] = useState({ link: '', name: '', token: '' })
  const [tokenFor, setTokenFor] = useState(null)   // { key, token }
  const load = () => api.get('/admin/ai-models').then((r) => { setD(r.data); setErr('') }).catch((e) => setErr(errorMessage(e)))
  useEffect(() => { load() }, [])
  const busy = d?.extra?.some((m) => m.downloading)
  useEffect(() => { if (!busy) return undefined; const t = setInterval(load, 1500); return () => clearInterval(t) }, [busy])

  const sw = async (id, v) => {
    try { setD((await api.put('/admin/ai-models/switches', { [id]: v })).data); toast.success(v ? 'Switched on' : 'Switched off', 'Applies to the next analysis.') }
    catch (e) { toast.error('Not saved', errorMessage(e)) }
  }
  const upd = async (key, patch) => {
    try { await api.put(`/admin/ai-models/extra/${key}`, patch); load() } catch (e) { toast.error('Not saved', errorMessage(e)) }
  }
  const add = async (e) => {
    e.preventDefault()
    try { await api.post('/admin/ai-models/extra', { link: form.link, name: form.name || null, token: form.token || null }); setAdding(false); setForm({ link: '', name: '', token: '' }); toast.info('Downloading the model', 'You can leave this page.'); load() }
    catch (e2) { toast.error('Not added', errorMessage(e2)) }
  }
  const download = async (key, token) => {
    try { await api.post(`/admin/ai-models/extra/${key}/download`, { token: token || null }); setTokenFor(null); load() } catch (e) { toast.error('Could not start', errorMessage(e)) }
  }
  const remove = async (m) => {
    if (!window.confirm(`Remove ${m.name} from this computer?`)) return
    try { await api.delete(`/admin/ai-models/extra/${m.key}`); toast.success('Removed'); load() } catch (e) { toast.error('Not removed', errorMessage(e)) }
  }
  if (err) return <ErrorAlert message={err} onRetry={load} />
  if (!d) return <Skeleton className="h-96" />
  return (
    <div className="space-y-6">
      {d.combined && (
        <Card className="p-5">
          <p className="text-xs font-bold uppercase tracking-wide text-accent">One combined model</p>
          <p className="mt-1 text-sm font-semibold text-ink">{d.combined.members?.length || 'All'} models answer together as one, with shares tuned together on 1,503 tuning photos.</p>
          <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[['Balanced accuracy', d.combined.test_bal_acc], ['Melanoma found', d.combined.test_melanoma_recall], ['Accuracy', d.combined.test_acc], ['Before tuning', d.combined.before_test_bal_acc]].map(([k, v]) => v != null && (
              <div key={k} className="rounded-xl bg-subtle px-3 py-2"><p className="text-lg font-extrabold text-ink">{(v * 100).toFixed(1)}%</p><p className="text-[11px] font-semibold text-muted">{k}</p></div>
            ))}
          </div>
          <p className="mt-2 text-[11px] text-muted">Measured once on 1,503 separate test photos (HAM10000) that no model saw while training or tuning. Extra models below are not part of this number.</p>
        </Card>
      )}
      <Card>
        <CardHeader icon={BrainCircuit} title="Built-in models" subtitle="The models inside SkinFair. Optional ones can be switched off; the change applies to the next analysis." />
        <ul className="divide-y divide-line">
          {d.core.map((m) => (
            <li key={m.id} className="flex flex-wrap items-center gap-3 px-5 py-3.5">
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-2 text-sm font-bold text-ink">{m.name} <Dot on={m.loaded && m.switch !== false} label={!m.loaded ? (m.switch === null ? 'standby (loads when needed)' : 'not installed') : m.switch === false ? 'off' : 'active'} />
                  {m.weight != null && m.loaded && <span className="text-[11px] font-semibold text-muted">{Math.round(m.weight * 100)}% of the result</span>}</p>
                <p className="text-xs text-muted">{m.role}</p>
              </div>
              {m.switch === null ? <span className="text-[11px] font-semibold text-muted">always on</span>
                : <Switch checked={m.switch} onChange={(v) => sw(m.id, v)} label={`${m.name} on or off`} disabled={!m.loaded} />}
            </li>
          ))}
        </ul>
      </Card>

      <Card>
        <div className="flex flex-wrap items-start justify-between gap-3 p-5 pb-2">
          <div>
            <p className="text-base font-bold text-ink">Extra models (second opinion)</p>
            <p className="max-w-2xl text-xs text-muted">Image-and-text models from Hugging Face (SigLIP or CLIP family, e.g. Google MedSigLIP or a dermatology CLIP). Each compares the photo with the 7 lesion types and shows its opinion next to the result. Its share of the result stays 0% unless you raise it. Models that come with a <b>head trained on HAM10000</b> (MONET, SigLIP so400m) work as real members of the combined model: they get the share you choose, up to the share that tested best. Models without a trained head only compare the photo with a sentence per lesion type, so together they never get more than 15%.</p>
          </div>
          <Button onClick={() => setAdding(true)}><Plus className="h-4 w-4" /> Add a model by link</Button>
        </div>
        <ul className="space-y-3 p-5 pt-3">
          {d.extra.map((m) => (
            <li key={m.key} className="rounded-2xl p-4 ring-1 ring-line">
              <div className="flex flex-wrap items-center gap-3">
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 text-sm font-bold text-ink">{m.name}
                    <Dot on={m.installed && m.enabled} label={m.downloading ? 'downloading' : !m.installed ? 'not downloaded' : m.enabled ? 'active' : 'off'} /></p>
                  <a href={m.link} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs font-semibold text-accent hover:underline">{m.repo} <ExternalLink className="h-3 w-3" /></a>
                  {m.installed && <span className="ml-2 text-xs text-muted">{(m.size_mb / 1000).toFixed(1)} GB</span>}
                </div>
                {m.installed && <Switch checked={m.enabled} onChange={(v) => upd(m.key, { enabled: v })} label={`${m.name} on or off`} />}
                {!m.installed && !m.downloading && <Button size="sm" onClick={() => setTokenFor({ key: m.key, token: '', name: m.name, repo: m.repo })}><Download className="h-4 w-4" /> Download</Button>}
                <Button size="sm" variant="secondary" onClick={() => remove(m)} aria-label={`Remove ${m.name}`}><Trash2 className="h-4 w-4" /></Button>
              </div>
              {m.downloading && (
                <div className="mt-3">
                  <p className="flex items-center gap-2 text-xs font-semibold text-ink"><Loader2 className="h-3.5 w-3.5 animate-spin text-accent" /> Downloading {m.downloaded_mb} of {m.total_mb || '…'} MB</p>
                  <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-subtle"><div className="h-full rounded-full bg-accent transition-all" style={{ width: `${m.total_mb ? Math.min(100, (m.downloaded_mb / m.total_mb) * 100) : 5}%` }} /></div>
                </div>
              )}
              {m.error && !m.downloading && <p className="mt-3 rounded-xl bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:text-red-300">{m.error}</p>}
              {m.trained && (
                <div className="mt-3 rounded-xl bg-emerald-500/10 px-3 py-2 text-xs text-emerald-800 ring-1 ring-emerald-500/20 dark:text-emerald-200">
                  <b>Trained on HAM10000</b> ({m.trained.n_train?.toLocaleString()} photos). Alone: {Math.round((m.trained.alone?.balanced_accuracy || 0) * 1000) / 10}% balanced accuracy on the test photos.
                  {m.trained.share > 0
                    ? <> Tested best share: <b>{Math.round(m.trained.share * 100)}%</b>; with it the combined model goes from {Math.round((m.trained.base?.balanced_accuracy || 0) * 1000) / 10}% to {Math.round((m.trained.combined?.balanced_accuracy || 0) * 1000) / 10}%.</>
                    : <> It did not improve the combined model in testing, so it is shown as a second opinion.</>}
                  {m.installed && m.enabled && m.trained.share > 0 && Math.abs(m.weight - m.trained.share) > 0.001 && (
                    <button type="button" className="ml-2 font-semibold underline" onClick={() => upd(m.key, { weight: m.trained.share })}>Use {Math.round(m.trained.share * 100)}%</button>
                  )}
                </div>
              )}
              {m.installed && (
                <div className="mt-3 flex items-center gap-3">
                  <span className="w-48 text-xs font-semibold text-ink">Share asked: {Math.round(m.weight * 100)}%{m.effective_share != null && m.weight > 0 ? ` · really used: ${Math.round(m.effective_share * 100)}%` : ''}</span>
                  <input type="range" min="0" max="0.5" step="0.05" defaultValue={m.weight} onMouseUp={(e) => upd(m.key, { weight: Number(e.target.value) })} onTouchEnd={(e) => upd(m.key, { weight: Number(e.target.value) })}
                    className="flex-1" aria-label={`${m.name} share of the result`} disabled={!m.enabled} />
                </div>
              )}
            </li>
          ))}
        </ul>
      </Card>

      <Modal open={adding} onClose={() => setAdding(false)} title="Add a model by link"
        footer={<><Button variant="secondary" onClick={() => setAdding(false)}>Cancel</Button><Button onClick={add} disabled={form.link.trim().length < 3}><Download className="h-4 w-4" /> Add and download</Button></>}>
        <form onSubmit={add} className="space-y-3">
          <label className="block"><span className="label">Hugging Face link</span>
            <div className="relative"><Link2 className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" /><input className="input !pl-10" autoFocus placeholder="https://huggingface.co/google/medsiglip-448" value={form.link} onChange={(e) => setForm({ ...form, link: e.target.value })} /></div></label>
          <label className="block"><span className="label">Name (optional)</span><input className="input" placeholder="e.g. Dermatology CLIP" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
          <label className="block"><span className="label">Hugging Face token (only for gated models)</span>
            <div className="relative"><KeyRound className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" /><input type="password" autoComplete="off" className="input !pl-10" placeholder="hf_… (used once, not saved)" value={form.token} onChange={(e) => setForm({ ...form, token: e.target.value })} /></div></label>
          <p className="text-xs text-muted">Works with image-and-text models of the SigLIP or CLIP family. Other kinds of models are refused with an explanation.</p>
        </form>
      </Modal>
      <Modal open={!!tokenFor} onClose={() => setTokenFor(null)} title={`Download ${tokenFor?.name || ''}`}
        footer={<><Button variant="secondary" onClick={() => setTokenFor(null)}>Cancel</Button><Button onClick={() => download(tokenFor.key, tokenFor.token)}><Download className="h-4 w-4" /> Download</Button></>}>
        <ol className="mb-3 list-decimal space-y-1 pl-5 text-sm text-ink2">
          <li>Open <a className="font-semibold text-accent underline" href={`https://huggingface.co/${tokenFor?.repo}`} target="_blank" rel="noreferrer">huggingface.co/{tokenFor?.repo}</a>, sign in and accept the terms if the page asks.</li>
          <li>Create a <b>read</b> token: Hugging Face → Settings → Access Tokens.</li>
          <li>Paste it here. It is used for this download only and is <b>not saved</b>.</li>
        </ol>
        <input type="password" autoComplete="off" className="input" placeholder="hf_…" value={tokenFor?.token || ''} onChange={(e) => setTokenFor((t) => ({ ...t, token: e.target.value }))} aria-label="Hugging Face token" />
      </Modal>
    </div>
  )
}
