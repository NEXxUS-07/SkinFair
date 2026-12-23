import { useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, Flame, GitCompareArrows, ListChecks, BookOpen } from 'lucide-react'
import { mediaUrl } from '../utils/api'
import { CLASS_META, pct } from '../utils/classes'
import { haptic } from '../utils/feel'

/** 10.0 results: story-style cards under the main answer (which is never hidden behind a swipe).
 *  Swipe or tap the arrows; the bars on top show where you are. Cards: heat map (animated), two AIs, what it means,
 *  next steps. */
export default function ResultStories({ cards }) {
  const list = cards.filter(Boolean)
  const box = useRef(null)
  const [i, setI] = useState(0)
  useEffect(() => {
    const el = box.current
    if (!el) return
    const on = () => setI(Math.round(el.scrollLeft / Math.max(1, el.clientWidth)))
    el.addEventListener('scroll', on, { passive: true })
    return () => el.removeEventListener('scroll', on)
  }, [])
  if (!list.length) return null
  const go = (n) => {
    const el = box.current
    const k = Math.max(0, Math.min(list.length - 1, n))
    el?.scrollTo({ left: k * el.clientWidth, behavior: 'smooth' })
    haptic('light')
  }
  return (
    <section className="rs relative" aria-roledescription="carousel" aria-label="More about this result" data-testid="result-stories">
      <div className="mb-2 flex gap-1.5 px-1" aria-hidden="true">
        {list.map((c, k) => <span key={c.key} className="h-1 flex-1 overflow-hidden rounded-full bg-black/10 dark:bg-white/15"><i className={`rs-bar block h-full rounded-full bg-accent ${k < i ? 'w-full' : k === i ? 'rs-on' : 'w-0'}`} /></span>)}
      </div>
      <div ref={box} className="rs-track flex snap-x snap-mandatory overflow-x-auto rounded-[26px]" style={{ scrollbarWidth: 'none' }}>
        {list.map((c, k) => (
          <article key={c.key} className="rs-card w-full flex-none snap-center p-0.5" aria-roledescription="slide" aria-label={`${k + 1} of ${list.length}: ${c.title}`} data-testid={`story-${c.key}`}>
            <div className="h-full rounded-[24px] bg-surface p-5 shadow-card ring-1 ring-black/[.04] dark:ring-line">
              <p className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[.14em] text-muted">{c.icon && <c.icon className="h-4 w-4 text-accent" />}{c.title}</p>
              <div className="mt-3">{c.body}</div>
            </div>
          </article>
        ))}
      </div>
      {list.length > 1 && <>
        <button type="button" aria-label="Previous" onClick={() => go(i - 1)} disabled={i === 0} className="press absolute left-1 top-1/2 hidden h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full bg-surface text-ink shadow-card disabled:opacity-0 sm:flex"><ChevronLeft className="h-5 w-5" /></button>
        <button type="button" aria-label="Next" onClick={() => go(i + 1)} disabled={i === list.length - 1} className="press absolute right-1 top-1/2 hidden h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full bg-surface text-ink shadow-card disabled:opacity-0 sm:flex"><ChevronRight className="h-5 w-5" /></button>
      </>}
    </section>
  )
}

/** The photo with the heat map sweeping in over it, then gently pulsing. */
export function AnimatedHeat({ photo, heat, label = 'Where the AI looked' }) {
  if (!photo || !heat) return null
  return (
    <figure>
      <div className="rs-heat relative mx-auto aspect-square w-full max-w-[340px] overflow-hidden rounded-2xl bg-black">
        <img src={photo} alt="Your photo" className="absolute inset-0 h-full w-full object-cover" />
        <img src={mediaUrl(heat)} alt="Heat map: red areas mattered most to the AI" className="rs-heat-map absolute inset-0 h-full w-full object-cover mix-blend-screen" />
        <span className="rs-scan pointer-events-none absolute inset-x-0 h-16" aria-hidden="true" />
      </div>
      <figcaption className="mt-2 text-center text-[12px] text-muted">{label}: red areas mattered most.</figcaption>
    </figure>
  )
}

const AGREE = {
  yes: ['Both AIs agree', 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'],
  partly: ['Same risk level, different type', 'bg-amber-500/14 text-amber-800 dark:text-amber-300'],
  no: ['The AIs disagree: see a doctor', 'bg-red-500/12 text-red-700 dark:text-red-300'],
}

/** Two different AIs (an image network and a vision transformer) side by side. */
export function TwoAIs({ u }) {
  const ops = u?.opinions
  if (!ops || ops.length < 2) return null
  const [label, tone] = AGREE[u.models_agree] || AGREE.partly
  return (
    <div data-testid="two-ais">
      <p className={`inline-flex rounded-full px-3 py-1 text-[13px] font-bold ${tone}`} data-testid="ai-agreement">{label}</p>
      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        {ops.map((o) => {
          const m = CLASS_META[o.predicted_class] || { full: o.predicted_class, color: '#888' }
          return (
            <div key={o.model} className="rounded-2xl bg-subtle p-3.5">
              <p className="text-[11px] font-semibold text-muted">{o.model}</p>
              <p className="mt-1 text-[15px] font-bold text-ink">{m.full}</p>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-black/10 dark:bg-white/10"><i className="rs-fill block h-full rounded-full" style={{ '--w': `${Math.round(o.confidence * 100)}%`, background: m.color }} /></div>
              <p className="mt-1 text-[12px] tabular-nums text-muted">{pct(o.confidence, 0)} sure · {o.risk} risk</p>
            </div>
          )
        })}
      </div>
      {u.models_agree === 'no' && <p className="mt-3 text-[13px] text-ink2">When two independent AIs reach different risk levels, the photo is hard to judge. A dermatologist should look at it.</p>}
    </div>
  )
}

export const STORY_ICONS = { heat: Flame, ais: GitCompareArrows, means: BookOpen, next: ListChecks }
