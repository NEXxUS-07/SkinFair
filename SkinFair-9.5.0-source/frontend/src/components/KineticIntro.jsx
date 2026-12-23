import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import BrandIcon from './BrandIcon'

/** 9.13 opening animation (about 3 s), in the style of a podcast/show intro: a grid of bold shapes pops in, the
 *  words beat in one by one, the shapes fly into the middle and become the app icon, the name rises, and the
 *  whole card wipes up to the app. Tap to skip. Off when the system asks for reduced motion. */
const SHAPES = [
  ['circle', '#4F7BFF'], ['quarter', '#FFFFFF'], ['square', '#22304F'],
  ['pill', '#FFFFFF'], ['ring', '#7FA6FF'], ['half', '#4F7BFF'],
  ['square', '#7FA6FF'], ['circle', '#FFFFFF'], ['quarter', '#4F7BFF'],
]
const WORDS = ['Snap.', 'Check.', 'Care.']
export const INTRO_MS = 3200

function Shape({ kind, color }) {
  const base = 'block h-full w-full'
  if (kind === 'circle') return <span className={`${base} rounded-full`} style={{ background: color }} />
  if (kind === 'ring') return <span className={`${base} rounded-full`} style={{ border: `10px solid ${color}` }} />
  if (kind === 'square') return <span className={`${base} rounded-[22%]`} style={{ background: color }} />
  if (kind === 'pill') return <span className={`${base} rounded-full`} style={{ background: color, transform: 'scaleY(.5)' }} />
  if (kind === 'half') return <span className={base} style={{ background: color, borderRadius: '999px 999px 0 0', transform: 'scaleY(.5) translateY(50%)' }} />
  return <span className={base} style={{ background: color, borderRadius: '100% 0 0 0' }} />
}

export default function KineticIntro({ onDone }) {
  const [gone, setGone] = useState(false)
  const done = useRef(false)
  const finish = () => {
    if (done.current) return
    done.current = true
    setGone(true)
    setTimeout(() => onDone?.(), 520)
  }
  useEffect(() => {
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    const t = setTimeout(finish, reduce ? 0 : INTRO_MS)
    return () => clearTimeout(t)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  return createPortal(
    <div role="presentation" onClick={finish} data-testid="kinetic-intro"
      className={`ki fixed inset-0 z-[120] flex cursor-pointer items-center justify-center overflow-hidden ${gone ? 'ki-out' : ''}`}>
      <div className="ki-bg absolute inset-0" />
      {/* 1. the shape grid */}
      <div className="ki-grid relative grid grid-cols-3 opacity-90 gap-[3vmin]" style={{ width: 'min(64vmin, 360px)', height: 'min(64vmin, 360px)' }}>
        {SHAPES.map(([k, c], i) => (
          <span key={i} className="ki-cell relative" style={{ '--i': i, '--dx': `${(1 - (i % 3)) * 100}%`, '--dy': `${(1 - Math.floor(i / 3)) * 100}%` }}>
            <Shape kind={k} color={c} />
          </span>
        ))}
      </div>
      {/* 2. the words, one per beat */}
      <div className="pointer-events-none absolute inset-x-0 text-center" style={{ top: 'calc(50% + min(32vmin, 180px) + 4vmin)' }}>
        {WORDS.map((w, i) => (
          <span key={w} className="ki-word absolute inset-x-0 block text-[clamp(44px,13vmin,120px)] font-extrabold leading-none tracking-tight text-white" style={{ '--w': i }}>{w}</span>
        ))}
      </div>
      {/* 3. the icon and the name */}
      <div className="ki-logo pointer-events-none absolute flex flex-col items-center">
        <span className="ki-icon block" style={{ width: 'min(34vmin, 180px)' }}><BrandIcon className="h-full w-full" /></span>
        <span className="ki-name mt-5 flex overflow-hidden text-[clamp(28px,7vmin,54px)] font-extrabold tracking-tight text-white">
          {'SkinFair'.split('').map((ch, i) => <span key={i} className="ki-ch inline-block" style={{ '--c': i }}>{ch}</span>)}
        </span>
        <span className="ki-tag mt-2 text-[13px] font-semibold uppercase tracking-[.3em] text-[#9DB6FF]">AI skin check</span>
      </div>
      <button type="button" onClick={(e) => { e.stopPropagation(); finish() }} className="absolute bottom-[max(24px,env(safe-area-inset-bottom))] right-5 rounded-full bg-white/10 px-4 py-2 text-xs font-bold text-white/80 backdrop-blur">Skip</button>
    </div>,
    document.body,
  )
}

/** Plays once per app start (session), signed in or not, and always with ?intro in the address (preview). */
export function shouldPlayIntro() {
  try {
    if (/[?&]intro\b/.test(window.location.search)) return true
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return false
    // the Linux/Windows/Mac app plays it in its own start window while the AI engine starts
    if (/SkinFairDesktop\//.test(navigator.userAgent)) return false
    if (sessionStorage.getItem('sf_kinetic')) return false
    sessionStorage.setItem('sf_kinetic', '1')
    return true
  } catch { return false }
}
