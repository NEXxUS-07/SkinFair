import { useState } from 'react'
import { DETAIL, SHAPES } from './BodyMap'

const LABEL = { 'upper extremity': 'arm', 'lower extremity': 'leg' }

/** Tap where the spot is on the body (front or back) to set the body site. */
export default function BodySitePicker({ value, onChange }) {
  const [view, setView] = useState(value === 'back' ? 'back' : 'front')
  const [hover, setHover] = useState(null)
  const shown = hover || value
  return (
    <div className="flex items-center gap-4">
      <svg viewBox="0 0 200 440" className="h-56 w-auto flex-none" role="group" aria-label={`Tap the body to choose where the spot is (${view} view)`}>
        {SHAPES[view].map((s, i) => {
          const on = s.site && s.site === value
          return (
            <path key={`${view}-${i}`} d={s.d} strokeWidth="1.6" strokeLinejoin="round"
              className={`stroke-frame outline-none transition-colors focus-visible:brightness-110 ${s.site ? 'cursor-pointer' : ''} ${on ? 'fill-brand-600' : s.site && hover === s.site ? 'fill-brand-300' : 'fill-[#C9D4CF] dark:fill-[#3B4B44]'}`}
              role={s.site ? 'button' : undefined} tabIndex={s.site ? 0 : -1} aria-pressed={s.site ? on : undefined}
              aria-label={s.site ? `${LABEL[s.site] || s.site}${on ? ' (chosen)' : ''}` : undefined}
              onMouseEnter={() => s.site && setHover(s.site)} onMouseLeave={() => setHover(null)}
              onClick={() => s.site && onChange(on ? '' : s.site)}
              onKeyDown={(e) => { if (s.site && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); onChange(on ? '' : s.site) } }}>
              {s.site && <title>{LABEL[s.site] || s.site}</title>}
            </path>
          )
        })}
        <g className="pointer-events-none stroke-white/50 dark:stroke-black/30" fill="none" strokeWidth="1" strokeLinecap="round">
          {DETAIL[view].map((d, i) => <path key={i} d={d} />)}
        </g>
      </svg>
      <div className="min-w-0 space-y-2">
        <div className="inline-flex rounded-full bg-subtle p-1 ring-1 ring-inset ring-line" role="group" aria-label="Body side">
          {['front', 'back'].map((v) => (
            <button type="button" key={v} onClick={() => setView(v)} aria-pressed={view === v}
              className={`rounded-full px-3 py-1 text-xs font-semibold capitalize ${view === v ? 'bg-surface text-ink shadow-sm' : 'text-muted'}`}>{v}</button>
          ))}
        </div>
        <p className="text-sm text-muted">Tap where the spot is.</p>
        <p className="text-base font-bold capitalize text-ink" aria-live="polite">{shown ? (LABEL[shown] || shown) : 'Not set'}</p>
        {value && <button type="button" onClick={() => onChange('')} className="text-xs font-semibold text-muted underline">Clear</button>}
      </div>
    </div>
  )
}
