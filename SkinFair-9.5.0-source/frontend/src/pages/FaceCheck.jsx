import { useRef, useState } from 'react'
import { Camera, Loader2, Moon, RotateCcw, Smile, Sun, Trash2, TrendingDown, TrendingUp } from 'lucide-react'
import { Button, Card, EmptyState, ErrorAlert, PageHeader, Toggle } from '../components/ui'
import { useToast } from '../context/ToastContext'
import useAsync from '../hooks/useAsync'
import { errorMessage, faceApi, mediaUrl } from '../utils/api'
import { fmtDate } from '../utils/classes'
import { feel } from '../utils/feel'

const TONE = { low: ['#10b981', 'Good'], medium: ['#f59e0b', 'Some'], high: ['#ef4444', 'Noticeable'] }

/** 10.0 face skin analysis: a selfie gives cosmetic scores and a personal routine. */
export default function FaceCheck() {
  const toast = useToast()
  const input = useRef(null)
  const [opts, setOpts] = useState({ sensitive: false, pregnant: false })
  const [preview, setPreview] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [res, setRes] = useState(null)
  const hist = useAsync(() => faceApi.list(), [])

  const pick = async (file) => {
    if (!file) return
    setPreview(URL.createObjectURL(file)); setError(''); setRes(null); setBusy(true)
    try {
      const r = await faceApi.analyse(file, opts)
      setRes(r); feel.done(); hist.reload()
    } catch (e) { setError(errorMessage(e)); feel.error() } finally { setBusy(false) }
  }
  const remove = async (id) => {
    if (!window.confirm('Delete this face scan?')) return
    try { await faceApi.remove(id); hist.reload(); if (res?.id === id) setRes(null) } catch (e) { toast.error('Not deleted', errorMessage(e)) }
  }
  const scans = Array.isArray(hist.data) ? hist.data : []

  return (
    <div className="animate-fadein space-y-5" data-testid="face-page">
      <PageHeader title="Face skin analysis" subtitle="A selfie gives scores for acne, pigmentation, lines, dark circles and redness, with a routine for you" />
      <input ref={input} type="file" accept="image/*" capture="user" className="hidden" onChange={(e) => { pick(e.target.files?.[0]); e.target.value = '' }} />

      {!res && (
        <Card className="relative overflow-hidden p-6 sm:p-8">
          <div className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-accent/15 blur-3xl" />
          <div className="relative grid items-center gap-6 sm:grid-cols-[minmax(0,1fr)_220px]">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-[.16em] text-accent">Selfie check</p>
              <h2 className="mt-2 text-[26px] font-extrabold leading-tight tracking-tight text-ink">How is your skin today?</h2>
              <ul className="mt-3 space-y-1.5 text-[14px] text-ink2">
                <li>• Face the camera straight, whole face in the frame</li>
                <li>• Daylight from the front, no strong shadows or flash glare</li>
                <li>• No make-up or filters, hair away from the forehead</li>
              </ul>
              <div className="mt-4 flex flex-wrap gap-4">
                <Toggle checked={opts.sensitive} onChange={(v) => setOpts((o) => ({ ...o, sensitive: v }))} label="Sensitive skin" />
                <Toggle checked={opts.pregnant} onChange={(v) => setOpts((o) => ({ ...o, pregnant: v }))} label="Pregnant or breastfeeding" />
              </div>
              <Button className="mt-5" size="lg" onClick={() => input.current?.click()} disabled={busy} data-testid="face-take">
                {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <Camera className="h-5 w-5" />} {busy ? 'Analysing…' : 'Take a selfie'}
              </Button>
            </div>
            <div className="fc-frame relative mx-auto aspect-[3/4] w-[200px] overflow-hidden rounded-[40%] bg-subtle ring-4 ring-accent/30">
              {preview ? <img src={preview} alt="" className="h-full w-full object-cover" /> : <Smile className="absolute inset-0 m-auto h-20 w-20 text-accent/40" />}
              {busy && <span className="fc-scan pointer-events-none absolute inset-x-0 h-12" aria-hidden="true" />}
            </div>
          </div>
          {error && <div className="relative mt-5"><ErrorAlert title="Try another selfie" message={error} onRetry={() => input.current?.click()} /></div>}
        </Card>
      )}

      {res && <FaceResult r={res} preview={preview || mediaUrl(res.image_url)} onAgain={() => { setRes(null); setPreview(null) }} />}

      <Card className="p-5">
        <p className="text-sm font-bold text-ink">Your face scans</p>
        {!scans.length && <div className="mt-3"><EmptyState icon={Smile} title="No scans yet" text="Your selfies and scores appear here, so you can follow your skin over time." /></div>}
        {scans.length > 0 && <ScoreTrend scans={scans} />}
        <ul className="mt-3 grid gap-2 sm:grid-cols-2">
          {scans.map((s) => (
            <li key={s.id} className="flex items-center gap-3 rounded-2xl bg-subtle p-2.5">
              <img src={mediaUrl(s.image_url)} alt="" className="h-12 w-12 rounded-xl object-cover" />
              <button type="button" className="min-w-0 flex-1 text-left" onClick={() => { setRes(s); setPreview(null); window.scrollTo({ top: 0, behavior: 'smooth' }) }}>
                <p className="text-sm font-bold text-ink">Skin score {s.overall}</p>
                <p className="text-xs text-muted">{fmtDate(s.created_at)}</p>
              </button>
              <button type="button" className="icon-btn h-9 w-9" aria-label="Delete scan" onClick={() => remove(s.id)}><Trash2 className="h-4 w-4" /></button>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  )
}

function Ring({ value }) {
  const c = 2 * Math.PI * 52
  return (
    <svg viewBox="0 0 120 120" className="h-36 w-36 -rotate-90" aria-hidden="true">
      <circle cx="60" cy="60" r="52" fill="none" strokeWidth="10" className="stroke-black/10 dark:stroke-white/10" />
      <circle cx="60" cy="60" r="52" fill="none" strokeWidth="10" strokeLinecap="round" className="fc-ring stroke-accent"
        style={{ strokeDasharray: c, '--off': c * (1 - value / 100), strokeDashoffset: c }} />
    </svg>
  )
}

export function FaceResult({ r, preview, onAgain }) {
  return (
    <div className="space-y-4" data-testid="face-result">
      <Card className="relative overflow-hidden p-5 sm:p-6">
        <div className="grid items-center gap-5 sm:grid-cols-[auto_minmax(0,1fr)]">
          <div className="relative mx-auto">
            <Ring value={r.overall} />
            <div className="absolute inset-0 flex flex-col items-center justify-center"><span className="text-[38px] font-extrabold leading-none text-ink">{r.overall}</span><span className="text-[11px] font-semibold text-muted">skin score</span></div>
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-3">
              {preview && <img src={preview} alt="" className="h-14 w-14 rounded-2xl object-cover" />}
              <div><p className="text-lg font-extrabold text-ink">Your skin today</p>{r.previous_at && <p className="text-xs text-muted">Compared with {fmtDate(r.previous_at)}</p>}</div>
            </div>
            <ul className="mt-4 space-y-2.5">
              {r.concerns.map((c, i) => {
                const [col, word] = TONE[c.level]
                const ch = r.change?.[c.key]
                return (
                  <li key={c.key} style={{ '--i': i }} className="fc-row">
                    <div className="flex items-baseline justify-between gap-2 text-[14px]">
                      <span className="font-semibold text-ink">{c.label}</span>
                      <span className="flex items-center gap-1.5 text-[12px] text-muted">
                        {ch ? <span className={`inline-flex items-center gap-0.5 font-bold ${ch > 0 ? 'text-red-500' : 'text-emerald-500'}`}>{ch > 0 ? <TrendingUp className="h-3.5 w-3.5" /> : <TrendingDown className="h-3.5 w-3.5" />}{Math.abs(ch)}</span> : null}
                        {word} · {c.score}
                      </span>
                    </div>
                    <div className="mt-1 h-2 overflow-hidden rounded-full bg-black/10 dark:bg-white/10"><i className="rs-fill block h-full rounded-full" style={{ '--w': `${Math.max(3, c.score)}%`, background: col }} /></div>
                  </li>
                )
              })}
            </ul>
          </div>
        </div>
        {r.tips?.length > 0 && <ul className="mt-4 space-y-1 rounded-2xl bg-subtle p-3 text-[13px] text-ink2">{r.tips.map((t) => <li key={t}>• {t}</li>)}</ul>}
        <p className="mt-4 text-[12px] text-muted">{r.note}</p>
        {onAgain && <Button variant="secondary" className="mt-4" onClick={onAgain}><RotateCcw className="h-4 w-4" /> New selfie</Button>}
      </Card>
      <div className="grid gap-4 md:grid-cols-2">
        <Routine title="Morning" icon={Sun} steps={r.routine?.morning} />
        <Routine title="Evening" icon={Moon} steps={r.routine?.evening} />
      </div>
      {r.routine?.tips?.length > 0 && <Card className="p-5"><p className="text-sm font-bold text-ink">Good to know</p><ul className="mt-2 space-y-1.5 text-[14px] text-ink2">{r.routine.tips.map((t) => <li key={t}>• {t}</li>)}</ul></Card>}
    </div>
  )
}

function Routine({ title, icon: Icon, steps = [] }) {
  return (
    <Card className="p-5">
      <p className="flex items-center gap-2 text-sm font-bold text-ink"><Icon className="h-4 w-4 text-accent" /> {title} routine</p>
      <ol className="mt-3 space-y-2.5">
        {steps.map((s, i) => (
          <li key={s.step} className="flex gap-3"><span className="flex h-6 w-6 flex-none items-center justify-center rounded-full bg-accent-soft text-xs font-bold text-accent">{i + 1}</span>
            <div><p className="text-[14px] font-semibold text-ink">{s.step}</p><p className="text-[12.5px] text-muted">{s.why}</p></div></li>
        ))}
      </ol>
    </Card>
  )
}

function ScoreTrend({ scans }) {
  const pts = [...scans].reverse().slice(-12)
  if (pts.length < 2) return null
  const W = 300, H = 60
  const xy = pts.map((s, i) => [(i / (pts.length - 1)) * W, H - (s.overall / 100) * H])
  return (
    <svg viewBox={`0 0 ${W} ${H + 4}`} className="mt-3 h-16 w-full" role="img" aria-label="Skin score over time">
      <polyline points={xy.map((p) => p.join(',')).join(' ')} fill="none" strokeWidth="2.5" className="stroke-accent" strokeLinecap="round" strokeLinejoin="round" />
      {xy.map(([x, y], i) => <circle key={i} cx={x} cy={y} r="3.5" className="fill-accent" />)}
    </svg>
  )
}
