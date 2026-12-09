import { useEffect, useState } from 'react'
import { Bot, CheckCircle2, FlaskConical, Info, Loader2, PlugZap, Save, XCircle } from 'lucide-react'
import { Badge, Button, Card, CardHeader, ErrorAlert, Skeleton, Switch } from '../../components/ui'
import { useToast } from '../../context/ToastContext'
import useAsync from '../../hooks/useAsync'
import { adminApi, errorMessage } from '../../utils/api'
import { fmtDate } from '../../utils/classes'

const pct = (v) => (v == null ? '—' : `${(v * 100).toFixed(1)}%`)

export default function LocalAI() {
  const toast = useToast()
  const { data, loading, error, reload } = useAsync(() => adminApi.ollama(), [])
  const [f, setF] = useState(null)
  const [conn, setConn] = useState(null)
  const [busy, setBusy] = useState('')
  useEffect(() => { if (data) setF(data.settings) }, [data])
  useEffect(() => {
    if (!data?.evaluation_status?.running) return undefined
    const t = setTimeout(reload, 4000)
    return () => clearTimeout(t)
  }, [data, reload])
  if (loading && !f) return <Skeleton className="h-96" />
  if (error) return <ErrorAlert message={error} onRetry={reload} />
  if (!f) return null

  const test = async () => {
    setBusy('test')
    try { setConn(await adminApi.testOllama(f.base_url)) } catch (e) { setConn({ ok: false, message: errorMessage(e), models: [] }) } finally { setBusy('') }
  }
  const save = async () => {
    setBusy('save')
    try { setF(await adminApi.saveOllama(f)); toast.success('Local AI settings saved') } catch (e) { toast.error('Could not save', errorMessage(e)) } finally { setBusy('') }
  }
  const evaluate = async () => {
    try { await adminApi.evaluateOllama({ per_class: 10, model: f.vision_model }); toast.info('Evaluation started', 'About 70 test images; this can take several minutes.'); reload() } catch (e) { toast.error('Could not start', errorMessage(e)) }
  }
  const models = conn?.models || []
  const textModels = models.filter((m) => !m.vision).concat(models.filter((m) => m.vision))
  const visionModels = models.filter((m) => m.vision)
  const ev = data.evaluation
  const st = data.evaluation_status
  const evMatches = ev && ev.model === f.vision_model

  return (
    <div className="space-y-6">
      <PanDermCard />
      <Card>
        <CardHeader icon={Bot} title="Local AI with Ollama" subtitle="Runs language models on this computer: nothing leaves the machine. Optional."
          action={<Switch checked={f.enabled} label="Use Ollama" onChange={(v) => setF({ ...f, enabled: v })} />} />
        <div className="space-y-5 p-5">
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex-1"><span className="label">Ollama address</span><input className="input" value={f.base_url} onChange={(e) => setF({ ...f, base_url: e.target.value })} /></label>
            <Button variant="secondary" onClick={test} disabled={busy === 'test'}>{busy === 'test' ? <Loader2 className="h-4 w-4 animate-spin" /> : <PlugZap className="h-4 w-4" />} Test connection</Button>
          </div>
          {conn && <p className={`flex gap-2 rounded-2xl p-3 text-sm ${conn.ok ? 'bg-emerald-50 text-emerald-800 dark:bg-emerald-500/10 dark:text-emerald-200' : 'bg-red-50 text-red-800 dark:bg-red-500/10 dark:text-red-200'}`}>
            {conn.ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 flex-none" /> : <XCircle className="mt-0.5 h-4 w-4 flex-none" />}{conn.message}</p>}
          <div className="grid gap-4 sm:grid-cols-2">
            <label><span className="label">Text model (assistant, summaries)</span>
              {models.length ? <select className="input" value={f.model} onChange={(e) => setF({ ...f, model: e.target.value })}><option value="">— choose —</option>{textModels.map((m) => <option key={m.name} value={m.name}>{m.name}{m.vision ? ' (vision)' : ''}</option>)}</select>
                : <input className="input" placeholder="llama3.2:3b (test the connection to pick from a list)" value={f.model} onChange={(e) => setF({ ...f, model: e.target.value })} />}</label>
            <label><span className="label">Vision model (second opinion)</span>
              {models.length ? <select className="input" value={f.vision_model} onChange={(e) => setF({ ...f, vision_model: e.target.value })}><option value="">— none —</option>{visionModels.map((m) => <option key={m.name} value={m.name}>{m.name}</option>)}</select>
                : <input className="input" placeholder="qwen2.5vl:7b" value={f.vision_model} onChange={(e) => setF({ ...f, vision_model: e.target.value })} />}</label>
          </div>
          <div className="space-y-3">
            {[['use_for_assistant', 'Use for the assistant', 'Answers go through the same safety checks as before (no doses, no diagnosis, minimum urgency).'],
              ['use_for_summaries', 'Use for analysis summaries', 'Clinician notes and patient-friendly summaries. Without it a fixed template is used.']].map(([k, l, t]) => (
              <div key={k} className="flex items-center justify-between gap-4"><div><p className="text-sm font-medium text-ink">{l}</p><p className="text-xs text-muted">{t}</p></div><Switch checked={!!f[k]} label={l} onChange={(v) => setF({ ...f, [k]: v })} /></div>
            ))}
          </div>
          <div className="flex justify-end"><Button onClick={save} disabled={busy === 'save'}>{busy === 'save' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save</Button></div>
        </div>
      </Card>

      <Card>
        <CardHeader icon={FlaskConical} title="Vision second opinion" subtitle="Shows a general vision model's guess next to each analysis. Advisory only, off by default."
          action={<Switch checked={!!f.vision_second_opinion} label="Vision second opinion" disabled={!f.vision_model} onChange={(v) => setF({ ...f, vision_second_opinion: v })} />} />
        <div className="space-y-4 p-5 text-sm">
          <p className="flex gap-2 rounded-2xl bg-subtle p-3 text-xs text-ink2"><Info className="mt-0.5 h-4 w-4 flex-none text-accent" />
            General-purpose vision models are not trained on dermoscopy. Evaluate the model on the held-out test images first: if it scores below SkinFair&apos;s classifier the second opinion is switched off automatically. Each analysis waits for the vision model, so it is slower.</p>
          {ev ? (
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="rounded-2xl ring-1 ring-line p-3"><p className="text-xs text-muted">{ev.model}</p><p className="text-xl font-bold text-ink">{pct(ev.vision.balanced_accuracy)}</p><p className="text-xs text-muted">balanced accuracy · {pct(ev.vision.accuracy)} accuracy</p></div>
              <div className="rounded-2xl ring-1 ring-line p-3"><p className="text-xs text-muted">SkinFair classifier, same images</p><p className="text-xl font-bold text-ink">{pct(ev.classifier.balanced_accuracy)}</p><p className="text-xs text-muted">balanced accuracy · {pct(ev.classifier.accuracy)} accuracy</p></div>
              <div className="rounded-2xl ring-1 ring-line p-3"><p className="text-xs text-muted">Verdict</p><p className="mt-1"><Badge tone={ev.verdict === 'better' ? 'green' : 'red'}>{ev.verdict === 'better' ? 'Better than the classifier' : 'Worse than the classifier'}</Badge></p><p className="mt-1 text-xs text-muted">{ev.n} images · {fmtDate(ev.evaluated_at)}{ev.invalid_answers ? ` · ${ev.invalid_answers} unusable answers` : ''}</p></div>
            </div>
          ) : <p className="text-muted">Not evaluated yet.</p>}
          {ev && !evMatches && f.vision_model && <p className="text-xs text-amber-700 dark:text-amber-300">The evaluation above is for another model ({ev.model}). Evaluate {f.vision_model} before relying on it.</p>}
          {st?.error && <p className="text-xs text-red-600">Last evaluation failed: {st.error}</p>}
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="secondary" onClick={evaluate} disabled={!f.vision_model || st?.running}>{st?.running ? <Loader2 className="h-4 w-4 animate-spin" /> : <FlaskConical className="h-4 w-4" />} {st?.running ? `Evaluating… ${st.done}/${st.total}` : 'Evaluate on test images'}</Button>
            <Button onClick={save} disabled={busy === 'save'}><Save className="h-4 w-4" /> Save</Button>
          </div>
        </div>
      </Card>
    </div>
  )
}

/** PanDerm, a dermatology foundation model: an extra member of the analysis ensemble. Its weights are licensed for
 *  non-commercial use only and are not shipped with the app: the administrator downloads the original file. */
function PanDermCard() {
  const toast = useToast()
  const { data, reload } = useAsync(() => adminApi.panderm(), [])
  const dl = data?.download
  useEffect(() => {
    if (!dl?.running) return undefined
    const t = setTimeout(reload, 1500)
    return () => clearTimeout(t)
  }, [dl?.running, dl?.done]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!data) return null
  const start = async () => {
    try { await adminApi.downloadPanderm(); reload() } catch (e) { toast.error('Could not start the download', errorMessage(e)) }
  }
  const ev = data.evaluation
  const large = data.variant === 'large'
  const p = dl?.total ? Math.round((dl.done / dl.total) * 100) : null
  return (
    <Card>
      <CardHeader icon={FlaskConical} title="PanDerm dermatology model" subtitle={`PanDerm ${large ? 'Large (ViT-L/16, ~300M parameters)' : 'Base (ViT-B/16, ~86M parameters)'}, pre-trained by its authors on dermatology images (Nature Medicine 2025). Here it gives ${Math.round((data.weight || 0) * 100)}% of every analysis.`}
        action={data.active ? <Badge tone="green">Active</Badge> : data.adopted ? <Badge>Not installed</Badge> : <Badge tone="amber">Not used</Badge>} />
      <div className="space-y-4 p-5 text-sm">
        {ev && (
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-2xl bg-subtle p-3"><p className="text-xs font-semibold text-muted">Before (validation)</p><p className="text-xl font-extrabold text-ink">{pct(ev.val?.current_bal_acc)}</p><p className="text-xs text-muted">balanced accuracy</p></div>
            <div className="rounded-2xl bg-subtle p-3"><p className="text-xs font-semibold text-muted">With PanDerm (validation)</p><p className="text-xl font-extrabold text-ink">{pct(ev.val?.mixed_bal_acc)}</p><p className="text-xs text-muted">weight {data.weight ?? '—'}</p></div>
            <div className="rounded-2xl bg-subtle p-3"><p className="text-xs font-semibold text-muted">Test set, with PanDerm</p><p className="text-xl font-extrabold text-ink">{pct(ev.test?.mixed?.bal_acc)}</p><p className="text-xs text-muted">before {pct(ev.test?.current?.bal_acc)}</p></div>
          </div>
        )}
        <ul className="grid gap-2 rounded-2xl bg-subtle p-4 text-[13px] text-ink2 sm:grid-cols-2">
          <li><b className="text-ink">Pre-training (authors):</b> over 2 million dermatology images, per the PanDerm paper; SkinFair uses their {large ? 'full Large' : 'smaller Base'} version</li>
          <li><b className="text-ink">Trained in SkinFair:</b> a 7-class layer on 7,009 real HAM10000 photos (no synthetic images)</li>
          <li><b className="text-ink">Weight chosen on:</b> 1,503 real tuning photos</li>
          <li><b className="text-ink">Tested on:</b> 1,503 real photos never used in training</li>
        </ul>
        {!data.adopted && <p className="flex gap-2 text-ink2"><Info className="mt-0.5 h-4 w-4 flex-none text-muted" />PanDerm did not improve accuracy on the validation photos, so analysis does not use it. {ev?.decision}</p>}
        {data.adopted && !data.installed && (
          <div className="space-y-3">
            <p className="text-ink2">The model file ({data.size_mb} MB) is downloaded from the authors once and kept in this computer's data folder.</p>
            {dl?.running ? (
              <div><div className="h-2 overflow-hidden rounded-full bg-subtle"><div className="h-full rounded-full bg-accent transition-all" style={{ width: `${p ?? 5}%` }} /></div>
                <p className="mt-1 text-xs text-muted">Downloading… {Math.round(dl.done / 1048576)} MB{p != null ? ` (${p}%)` : ''}</p></div>
            ) : <Button onClick={start}><Loader2 className={`h-4 w-4 ${dl?.running ? 'animate-spin' : 'hidden'}`} />Download and switch on</Button>}
            {dl?.error && <p className="flex gap-2 text-red-600 dark:text-red-400"><XCircle className="h-4 w-4 flex-none" />{dl.error}</p>}
          </div>
        )}
        {data.active && <p className="flex gap-2 text-ink2"><CheckCircle2 className="mt-0.5 h-4 w-4 flex-none text-emerald-600" />Every new analysis includes PanDerm's opinion.</p>}
        <p className="text-xs text-muted">Yan S. et al., “A multimodal vision foundation model for clinical dermatology”, Nature Medicine 2025. Licence CC BY-NC-ND 4.0: free for non-commercial use with credit; a paid product needs the authors&apos; permission.</p>
      </div>
    </Card>
  )
}
