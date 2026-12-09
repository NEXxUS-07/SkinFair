import { useEffect, useRef, useState } from 'react'
import { ArrowUpRight, Circle, Loader2, Pencil, Save, Type, Undo2, X } from 'lucide-react'
import { useToast } from '../context/ToastContext'
import { annotationApi, errorMessage, mediaUrl } from '../utils/api'

const COLORS = ['#ef4444', '#f59e0b', '#22c55e', '#2563eb', '#ffffff']
const TOOLS = [['pen', Pencil, 'Pen'], ['circle', Circle, 'Circle'], ['arrow', ArrowUpRight, 'Arrow'], ['text', Type, 'Text']]

/** The doctor's marks drawn over a photo (read-only). Coordinates are 0..1 of the photo. */
export function MarksOverlay({ items, className = '' }) {
  if (!items?.length) return null
  return (
    <svg viewBox="0 0 1 1" preserveAspectRatio="none" className={`pointer-events-none absolute inset-0 h-full w-full ${className}`} aria-hidden="true">
      <defs>{COLORS.map((c) => <marker key={c} id={`ah${c.slice(1)}`} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill={c} /></marker>)}</defs>
      {items.map((m, i) => {
        const sw = 0.007
        if (m.tool === 'pen') return <polyline key={i} points={m.points.map(([x, y]) => `${x},${y}`).join(' ')} fill="none" stroke={m.color} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" />
        if (m.tool === 'circle') {
          const [[x1, y1], [x2, y2]] = [m.points[0], m.points[m.points.length - 1]]
          return <ellipse key={i} cx={(x1 + x2) / 2} cy={(y1 + y2) / 2} rx={Math.abs(x2 - x1) / 2} ry={Math.abs(y2 - y1) / 2} fill="none" stroke={m.color} strokeWidth={sw} />
        }
        if (m.tool === 'arrow') {
          const [[x1, y1], [x2, y2]] = [m.points[0], m.points[m.points.length - 1]]
          return <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} stroke={m.color} strokeWidth={sw} markerEnd={`url(#ah${(COLORS.includes(m.color) ? m.color : COLORS[0]).slice(1)})`} />
        }
        const [x, y] = m.points[0] || [0.5, 0.5]
        return <text key={i} x={x} y={y} fill={m.color} fontSize="0.05" fontWeight="700" stroke="rgba(0,0,0,.55)" strokeWidth="0.004" paintOrder="stroke">{m.text}</text>
      })}
    </svg>
  )
}

/** Draw on the photo with finger or mouse; saved with the case. */
export default function Annotator({ predictionId, image, editable = true, onSaved }) {
  const toast = useToast()
  const [items, setItems] = useState(null)
  const [tool, setTool] = useState('circle')
  const [color, setColor] = useState(COLORS[0])
  const [draft, setDraft] = useState(null)
  const [busy, setBusy] = useState(false)
  const box = useRef(null)
  useEffect(() => { annotationApi.get(predictionId).then((d) => setItems(d.items)).catch(() => setItems([])) }, [predictionId])

  const at = (e) => {
    const r = box.current.getBoundingClientRect()
    return [Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))].map((v) => Math.round(v * 1000) / 1000)
  }
  const down = (e) => {
    if (!editable) return
    e.preventDefault()
    box.current.setPointerCapture?.(e.pointerId)
    const p = at(e)
    if (tool === 'text') {
      const text = window.prompt('Label text')
      if (text?.trim()) setItems((x) => [...x, { tool, color, points: [p], text: text.trim().slice(0, 200) }])
      return
    }
    setDraft({ tool, color, points: [p, p] })
  }
  const move = (e) => {
    if (!draft) return
    const p = at(e)
    setDraft((d) => ({ ...d, points: d.tool === 'pen' ? (d.points.length < 590 ? [...d.points, p] : d.points) : [d.points[0], p] }))
  }
  const up = () => {
    if (draft && Math.hypot(draft.points.at(-1)[0] - draft.points[0][0], draft.points.at(-1)[1] - draft.points[0][1]) > 0.01) setItems((x) => [...x, draft])
    setDraft(null)
  }
  const save = async () => {
    setBusy(true)
    try { const d = await annotationApi.save(predictionId, items); setItems(d.items); toast.success('Marks saved'); onSaved?.(d.items) } catch (e) { toast.error('Not saved', errorMessage(e)) } finally { setBusy(false) }
  }
  if (items === null) return <div className="aspect-square w-full animate-pulse rounded-2xl bg-subtle" />
  return (
    <div className="space-y-2">
      <div ref={box} className={`relative aspect-square w-full touch-none select-none overflow-hidden rounded-2xl ring-1 ring-line ${editable ? 'cursor-crosshair' : ''}`}
        onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerLeave={up}>
        <img src={mediaUrl(image)} alt="Case photo" className="h-full w-full object-cover" draggable={false} />
        <MarksOverlay items={draft ? [...items, draft] : items} />
      </div>
      {editable && (
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-full bg-subtle p-1" role="group" aria-label="Drawing tool">
            {TOOLS.map(([k, I, l]) => <button key={k} type="button" onClick={() => setTool(k)} aria-pressed={tool === k} title={l} aria-label={l}
              className={`rounded-full p-2 ${tool === k ? 'bg-surface text-ink shadow-card' : 'text-muted hover:text-ink'}`}><I className="h-4 w-4" /></button>)}
          </div>
          <div className="flex gap-1.5" role="group" aria-label="Colour">
            {COLORS.map((c) => <button key={c} type="button" onClick={() => setColor(c)} aria-label={`Colour ${c}`} aria-pressed={color === c}
              className={`h-7 w-7 rounded-full ring-2 ${color === c ? 'ring-ink' : 'ring-line'}`} style={{ background: c }} />)}
          </div>
          <button type="button" onClick={() => setItems((x) => x.slice(0, -1))} disabled={!items.length} className="rounded-full p-2 text-muted hover:bg-subtle hover:text-ink disabled:opacity-40" aria-label="Undo"><Undo2 className="h-4 w-4" /></button>
          <button type="button" onClick={() => setItems([])} disabled={!items.length} className="rounded-full p-2 text-muted hover:bg-subtle hover:text-red-600 disabled:opacity-40" aria-label="Clear all"><X className="h-4 w-4" /></button>
          <button type="button" onClick={save} disabled={busy} className="ml-auto inline-flex items-center gap-1.5 rounded-full bg-brand-600 px-4 py-2 text-sm font-bold text-white hover:bg-brand-700 disabled:opacity-60">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save marks</button>
        </div>
      )}
    </div>
  )
}
