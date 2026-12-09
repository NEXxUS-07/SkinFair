import { useEffect, useState } from 'react'

const PATHS = ['M46.2 0.9 L0.0 38.7 L0.0 52.8 L32.7 27.0 L33.0 44.7 L46.2 54.7 Z', 'M99.7 0.0 L65.7 27.0 L65.1 11.0 L51.6 0.3 L51.6 53.1 L99.7 15.4 Z']

/** Company logo mark (two angled strokes). Uses the current text colour. */
export function NexxusMark({ className = 'h-4 w-auto' }) {
  return (
    <svg viewBox="-1 -1 102 57" className={`flex-none ${className}`} aria-hidden="true" fill="currentColor">
      {PATHS.map((d) => <path key={d} d={d} />)}
    </svg>
  )
}

/** The company logo mark on its own: footer and corner badge. */
export function NexxusBadge({ className = '', light = false }) {
  return <span className={`inline-flex items-center ${className}`} aria-hidden="true"><NexxusMark className={`h-3.5 w-auto ${light ? 'text-white' : 'text-ink/70'}`} /></span>
}

/** Company intro (unused by default): the logo mark on black, then the app. */
export function NexxusIntro() {
  const [stage, setStage] = useState(() => {
    try {
      if (navigator.webdriver || sessionStorage.getItem('brand-intro')) return 'done'
      sessionStorage.setItem('brand-intro', '1')
    } catch { /* storage blocked: still show once */ }
    return 'show'
  })
  useEffect(() => {
    if (stage !== 'show') return undefined
    const a = setTimeout(() => setStage('fade'), 1500)
    const b = setTimeout(() => setStage('done'), 2100)
    return () => { clearTimeout(a); clearTimeout(b) }
  }, [stage])
  if (stage === 'done') return null
  return (
    <div role="presentation" onClick={() => setStage('done')}
      className={`fixed inset-0 z-[200] flex flex-col items-center justify-center bg-black transition-opacity duration-500 ${stage === 'fade' ? 'pointer-events-none opacity-0' : 'opacity-100'}`}>
      <NexxusMark className="h-16 w-auto animate-pop text-white sm:h-20" />
      <p className="absolute bottom-10 text-xs font-semibold tracking-wider text-white/50">SkinFair</p>
    </div>
  )
}
