import { useCallback, useEffect, useRef, useState } from 'react'
import { askNotificationPermission, notify } from '../utils/desktop'
import { useDropzone } from 'react-dropzone'
import { AlertTriangle, Boxes, CheckCircle2, Download, Loader2, Play, Square, Trash2, UploadCloud, XCircle } from 'lucide-react'
import PredictionDrawer from '../components/PredictionDrawer'
import { Badge, Button, Card, CardHeader, ClassBadge, EmptyState, PageHeader, Progress, RiskBadge } from '../components/ui'
import { useToast } from '../context/ToastContext'
import { errorMessage, predictApi } from '../utils/api'
import { CLASS_META, pct } from '../utils/classes'
import { IMAGE_TYPES } from '../utils/conditions'

const MAX_FILES = 30

export default function Batch() {
  const [items, setItems] = useState([])
  const [running, setRunning] = useState(false)
  const [explain, setExplain] = useState(false)
  const [sel, setSel] = useState(null)
  const stop = useRef(false)
  const toast = useToast()

  useEffect(() => () => items.forEach((i) => URL.revokeObjectURL(i.preview)), []) // eslint-disable-line react-hooks/exhaustive-deps

  const onDrop = useCallback((files) => {
    setItems((prev) => {
      const room = MAX_FILES - prev.length
      if (files.length > room) toast.info(`Only ${MAX_FILES} images per batch`, `${files.length - room} file(s) skipped`)
      return [...prev, ...files.slice(0, Math.max(0, room)).map((f) => ({
        id: `${f.name}-${f.size}-${Math.random().toString(36).slice(2, 7)}`, file: f, preview: URL.createObjectURL(f), status: 'queued',
      }))]
    })
  }, [toast])
  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop, multiple: true, maxSize: 10 * 1024 * 1024, accept: { 'image/jpeg': ['.jpg', '.jpeg'], 'image/png': ['.png'] }, disabled: running,
  })

  const update = (id, patch) => setItems((xs) => xs.map((x) => (x.id === id ? { ...x, ...patch } : x)))

  const run = async () => {
    askNotificationPermission()
    setRunning(true)
    stop.current = false
    const queue = items.filter((i) => i.status === 'queued' || i.status === 'error')
    for (const it of queue) {
      if (stop.current) break
      update(it.id, { status: 'running', error: null })
      try {
        const r = await predictApi.predict(it.file, { explain: true, shap: explain })
        update(it.id, { status: 'done', result: r })
      } catch (e) {
        update(it.id, { status: 'error', error: errorMessage(e) })
      }
    }
    setRunning(false)
    if (!stop.current) { toast.success('Batch complete', `${queue.length} image(s) processed`); notify('Batch complete', `${queue.length} image(s) analysed`) }
  }

  const done = items.filter((i) => i.status === 'done')
  const lesionDone = done.filter((i) => i.result.predicted_class)
  const high = lesionDone.filter((i) => i.result.risk_level === 'high').length
  const errors = items.filter((i) => i.status === 'error').length
  const progress = items.length ? (done.length + errors) / items.length : 0

  const exportCsv = () => {
    const rows = [['filename', 'predicted_class', 'class_name', 'risk', 'confidence', 'second_class', 'second_prob', 'prediction_id']]
    done.forEach(({ file, result: r }) => rows.push(r.predicted_class
      ? [file.name, r.predicted_class, r.class_name, r.risk_level, r.confidence.toFixed(4), r.top_3_classes[1]?.class, r.top_3_classes[1]?.probability.toFixed(4), r.id]
      : [file.name, r.image_type, r.skin_conditions?.[0]?.name || 'not skin', '', r.skin_conditions?.[0]?.probability.toFixed(4) || '', '', '', '']))
    const blob = new Blob([rows.map((r) => r.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\n')], { type: 'text/csv' })
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `batch_${new Date().toISOString().slice(0, 16)}.csv` })
    a.click()
    URL.revokeObjectURL(a.href)
  }

  return (
    <div className="animate-fadein space-y-6">
      <PageHeader eyebrow="Clinical" title="Batch analysis" subtitle={`Screen up to ${MAX_FILES} dermoscopic images in one go. Results are saved to history automatically.`}>
        {done.length > 0 && <Button variant="secondary" onClick={exportCsv}><Download className="h-4 w-4" /> Export CSV</Button>}
        {running
          ? <Button variant="danger" onClick={() => { stop.current = true }}><Square className="h-4 w-4" /> Stop</Button>
          : <Button onClick={run} disabled={!items.some((i) => i.status === 'queued' || i.status === 'error')}><Play className="h-4 w-4" /> Run batch</Button>}
      </PageHeader>

      <div className="grid gap-4 sm:grid-cols-4">
        {[['Images', items.length, Boxes, 'text-accent'], ['Completed', done.length, CheckCircle2, 'text-emerald-500'], ['High-risk', high, AlertTriangle, 'text-red-500'], ['Errors', errors, XCircle, 'text-amber-500']].map(([l, v, Icon, c]) => (
          <Card key={l} className="flex items-center gap-4 p-4">
            <Icon className={`h-8 w-8 ${c}`} />
            <div><p className="text-2xl font-bold tabular-nums text-ink">{v}</p><p className="text-xs text-muted">{l}</p></div>
          </Card>
        ))}
      </div>

      <Card>
        <div className="flex flex-col gap-4 p-5 md:flex-row md:items-center">
          <div {...getRootProps()} className={`flex flex-1 cursor-pointer items-center gap-4 rounded-xl border-2 border-dashed px-5 py-5 transition ${isDragActive ? 'border-brand-500 bg-accent-soft' : 'border-line hover:border-brand-400 hover:bg-subtle'} ${running ? 'pointer-events-none opacity-60' : ''}`}>
            <input {...getInputProps()} />
            <div className="flex h-11 w-11 flex-none items-center justify-center rounded-xl bg-accent-soft text-accent"><UploadCloud className="h-5 w-5" /></div>
            <div><p className="text-sm font-semibold text-ink">Drop images or click to add</p><p className="text-xs text-muted">JPG/PNG · {items.length}/{MAX_FILES} added</p></div>
          </div>
          <div className="flex flex-col gap-2 md:w-72">
            <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-line px-4 py-3">
              <span><span className="block text-sm font-medium text-ink">Include explanations</span><span className="text-xs text-muted">Adds SHAP (~5 s / image); Grad-CAM is always included</span></span>
              <input type="checkbox" checked={explain} onChange={(e) => setExplain(e.target.checked)} disabled={running} className="h-4 w-4 rounded border-line text-brand-600 focus:ring-brand-600" />
            </label>
            {items.length > 0 && !running && <Button variant="ghost" size="sm" onClick={() => setItems([])}><Trash2 className="h-3.5 w-3.5" /> Clear all</Button>}
          </div>
        </div>
        {items.length > 0 && <div className="px-5 pb-4"><Progress value={progress} className="h-1.5" /><p className="mt-1.5 text-xs text-muted">{Math.round(progress * 100)}% processed{running && ' · running…'}</p></div>}
      </Card>

      <Card>
        <CardHeader icon={Boxes} title="Queue & results" subtitle="Sorted in upload order · click a finished row for details" />
        {items.length === 0 ? <EmptyState icon={UploadCloud} title="No images in the queue" text="Add dermoscopic images above, then press “Run batch”." /> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm">
              <thead className="bg-subtle/60 text-left text-[11px] uppercase tracking-wide text-muted">
                <tr><th className="px-5 py-2.5 font-medium">Image</th><th className="px-5 py-2.5 font-medium">Status</th><th className="px-5 py-2.5 font-medium">Prediction</th><th className="px-5 py-2.5 font-medium">Risk</th><th className="px-5 py-2.5 font-medium">Confidence</th><th className="px-5 py-2.5" /></tr>
              </thead>
              <tbody className="divide-y divide-line">
                {items.map((it) => {
                  const r = it.result
                  return (
                    <tr key={it.id} onClick={() => r?.predicted_class && setSel(r)} className={`${r ? 'cursor-pointer hover:bg-subtle/60' : ''} transition-colors`}>
                      <td className="px-5 py-2.5"><div className="flex items-center gap-3"><img src={it.preview} alt="" className="h-10 w-10 rounded-lg object-cover ring-1 ring-line" /><span className="max-w-[180px] truncate text-ink2">{it.file.name}</span></div></td>
                      <td className="px-5 py-2.5">
                        {it.status === 'queued' && <Badge>Queued</Badge>}
                        {it.status === 'running' && <Badge tone="accent"><Loader2 className="h-3 w-3 animate-spin" /> Analyzing</Badge>}
                        {it.status === 'done' && <Badge tone="green"><CheckCircle2 className="h-3 w-3" /> Done</Badge>}
                        {it.status === 'error' && <span title={it.error}><Badge tone="red"><XCircle className="h-3 w-3" /> Failed</Badge></span>}
                      </td>
                      <td className="px-5 py-2.5">{r?.predicted_class ? <div className="flex flex-col gap-0.5"><ClassBadge cls={r.predicted_class} /><span className="text-xs text-muted">{CLASS_META[r.predicted_class].name}</span></div>
                        : r ? <div className="flex flex-col gap-0.5"><Badge tone={r.analysis_type === 'rejected' ? 'neutral' : 'accent'}>{IMAGE_TYPES[r.image_type]}</Badge><span className="max-w-[200px] truncate text-xs text-muted">{r.skin_conditions?.[0]?.name || 'Rejected — not skin'}</span></div> : <span className="text-muted">—</span>}</td>
                      <td className="px-5 py-2.5">{r?.predicted_class ? <RiskBadge risk={r.risk_level} short /> : <span className="text-muted">—</span>}</td>
                      <td className="px-5 py-2.5">{r?.predicted_class ? <div className="flex items-center gap-2"><Progress value={r.confidence} color={CLASS_META[r.predicted_class].color} className="h-1.5 w-16" /><span className="tabular-nums text-ink">{pct(r.confidence)}</span></div> : <span className="text-muted">—</span>}</td>
                      <td className="px-5 py-2.5 text-right">{!running && it.status !== 'done' && <button onClick={(e) => { e.stopPropagation(); setItems((xs) => xs.filter((x) => x.id !== it.id)) }} className="rounded p-1 text-muted hover:text-red-600" aria-label="Remove"><Trash2 className="h-4 w-4" /></button>}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <PredictionDrawer item={sel} onClose={() => setSel(null)} />
    </div>
  )
}
