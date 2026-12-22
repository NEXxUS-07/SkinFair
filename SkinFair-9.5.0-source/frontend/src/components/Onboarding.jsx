import { useEffect, useRef, useState } from 'react'
import { ArrowRight, ArrowUpRight, Camera, ChevronRight, Lock, ScanSearch, Sun } from 'lucide-react'
import Logo, { LogoMark } from './Logo'
import { DotArt } from './EmberKit'
import { useTheme } from '../context/ThemeContext'
import { APP_VERSION } from '../utils/version'

const KEY = 'skinfair_onboarded'
const SLIDES = [
  { icon: ScanSearch, title: 'Check a skin spot in seconds', text: 'Take a photo of a mole or spot. SkinFair compares it with thousands of dermatology images, tells you how urgent it looks and tracks how it changes over time.' },
  { icon: Camera, title: 'A good photo gives a good answer', text: 'Daylight, about 10 cm away, the spot in the middle, tap to focus, no flash glare. The camera guides you and checks every photo before the analysis.', tips: [[Sun, 'Daylight or a bright lamp'], [Camera, 'Close, sharp, spot in the middle']] },
  { icon: Lock, title: 'Your photos stay private', text: 'Photos and results are stored on your clinic\'s or your own SkinFair computer, not in a cloud. Only people you allow can see them. SkinFair supports, but never replaces, a doctor.' },
]

export const onboarded = () => { try { return localStorage.getItem(KEY) === '1' } catch { return true } }

/** Three short intro screens, shown once on each device after the first sign-in. */
export default function Onboarding({ onDone }) {
  const { uiStyle } = useTheme()
  const [i, setI] = useState(0)
  const done = () => { try { localStorage.setItem(KEY, '1') } catch { /* private mode */ } onDone() }
  if (uiStyle === 'ember') return <EmberWelcome onDone={done} />
  const s = SLIDES[i]
  const Icon = s.icon
  return (
    <div className="fixed inset-0 z-[80] flex items-end justify-center bg-black/50 p-0 backdrop-blur-sm sm:items-center sm:p-6" role="dialog" aria-modal="true" aria-label="Welcome to SkinFair">
      <div key={i} className="w-full max-w-md animate-pop rounded-t-[32px] bg-surface p-7 pb-[calc(1.75rem+var(--sab,0px))] shadow-pop sm:rounded-[32px]">
        <div className="mb-6 flex items-center justify-between">
          <Logo />
          <button type="button" onClick={done} className="text-sm font-semibold text-muted hover:text-ink">Skip</button>
        </div>
        <span className="flex h-16 w-16 items-center justify-center rounded-3xl bg-accent-soft text-accent"><Icon className="h-8 w-8" /></span>
        <h2 className="mt-5 text-[26px] font-extrabold leading-tight tracking-tight text-ink">{s.title}</h2>
        <p className="mt-2 text-[15px] leading-relaxed text-ink2">{s.text}</p>
        {s.tips && <ul className="mt-4 space-y-2">{s.tips.map(([I, t]) => <li key={t} className="flex items-center gap-3 rounded-2xl bg-subtle px-4 py-2.5 text-sm font-semibold text-ink"><I className="h-4 w-4 text-accent" />{t}</li>)}</ul>}
        <div className="mt-7 flex items-center justify-between">
          <div className="flex gap-1.5" aria-label={`Step ${i + 1} of ${SLIDES.length}`}>
            {SLIDES.map((_, j) => <span key={j} className={`h-2 rounded-full transition-all ${j === i ? 'w-6 bg-brand-600' : 'w-2 bg-line'}`} />)}
          </div>
          <button type="button" onClick={() => (i < SLIDES.length - 1 ? setI(i + 1) : done())}
            className="inline-flex h-12 items-center gap-1.5 rounded-full bg-brand-600 px-6 text-base font-bold text-white shadow-glow hover:bg-brand-700">
            {i < SLIDES.length - 1 ? <>Next <ChevronRight className="h-5 w-5" /></> : 'Get started'}
          </button>
        </div>
      </div>
    </div>
  )
}

/** Ember welcome: dot-matrix card, two-tone headline and "Swipe to get started" (drag the orange knob, or tap it). */
function EmberWelcome({ onDone }) {
  const track = useRef(null)
  const start = useRef(null)
  const [x, setX] = useState(0)
  const [clock, setClock] = useState(() => new Date())
  const [leaving, setLeaving] = useState(false)
  const finish = () => { if (leaving) return; setLeaving(true); setTimeout(onDone, 360) }
  const rise = (ms) => ({ className: 'intro-rise', style: { animationDelay: `${ms}ms` } })
  useEffect(() => { const t = setInterval(() => setClock(new Date()), 30000); return () => clearInterval(t) }, [])
  const max = () => (track.current ? track.current.clientWidth - 64 : 240)
  const down = (e) => { start.current = e.clientX - x; e.currentTarget.setPointerCapture?.(e.pointerId) }
  const move = (e) => { if (start.current != null) setX(Math.max(0, Math.min(max(), e.clientX - start.current))) }
  const up = () => { if (start.current == null) return; start.current = null; if (x > max() * 0.7) { setX(max()); setTimeout(finish, 120) } else setX(0) }
  return (
    <div className={`fixed inset-0 z-[80] flex flex-col overflow-hidden bg-[rgb(var(--canvas))] px-6 pb-[calc(1.5rem+var(--sab,0px))] pt-[calc(1.25rem+var(--sat,0px))] text-ink ${leaving ? 'intro-out' : ''}`} role="dialog" aria-modal="true" aria-label="Welcome to SkinFair" data-testid="ember-welcome">
      <div className="intro-glow pointer-events-none absolute -right-24 top-24 h-72 w-72 rounded-full bg-[#FF4F1A]/20 blur-3xl" aria-hidden="true" />
      <div {...rise(0)}><div className="relative flex items-center justify-between">
        <span className="flex items-center gap-2.5"><LogoMark className="h-9 w-9 lg:h-10 lg:w-10" /><span className="text-[22px] font-extrabold tracking-tight">SkinFair<sup className="text-[13px]">°</sup></span></span>
        <span className="text-[12px] text-muted">Version {APP_VERSION.split('.').slice(0, 2).join('.')}</span>
      </div></div>
      <div {...rise(120)}><div className="relative mt-5 rounded-[30px] bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,.04),0_20px_40px_-28px_rgba(0,0,0,.35)] [background-image:radial-gradient(rgb(0_0_0/.06)_1px,transparent_1px)] [background-size:12px_12px] dark:bg-[rgb(var(--surface))]">
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-white px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider shadow-sm dark:bg-white/10"><span className="h-1.5 w-1.5 rounded-full bg-[#FF4F1A]" />AI skin check</span>
          <span className="text-[11px] tabular-nums text-muted">{clock.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
        </div>
        <DotArt text="SF" animate delay={350} className="mx-auto my-8 w-[62%] text-ink" />
        <div className="flex items-end justify-between gap-3">
          <p className="text-[14px] font-medium leading-snug">on 7 skin conditions, explained<br />and tracked, always.</p>
          <span className="flex h-12 w-12 flex-none items-center justify-center rounded-full bg-[#111] text-white dark:bg-white dark:text-black"><ArrowUpRight className="h-5 w-5" /></span>
        </div>
        <p className="mt-3 text-[11px] text-muted">Checked against thousands of dermatology images · live</p>
      </div></div>
      <h1 className="relative mt-7 text-[38px] font-extrabold leading-[1.02] tracking-[-0.035em]"><span className="intro-rise block" style={{ animationDelay: '700ms' }}>Check smarter.</span><span className="intro-rise block text-black/30 dark:text-white/35" style={{ animationDelay: '820ms' }}>Care anywhere.</span></h1>
      <p style={{ animationDelay: '950ms' }} className="intro-rise relative mt-3 max-w-[22rem] text-[14px] leading-relaxed text-muted">Photograph a spot, get an explained result and talk to your clinic, beautifully simple. Your photos stay with your clinic.</p>
      <div style={{ animationDelay: '1100ms' }} className="intro-rise relative mt-auto pt-6">
        <div ref={track} className="relative flex h-16 items-center rounded-full bg-[#0b0b0b] p-2 text-white" data-testid="swipe-start">
          <span className="intro-shine w-full pl-16 text-center text-[14px] font-semibold" style={{ opacity: 1 - x / (max() || 1) }}>Swipe to get started</span>
          <span className="intro-chev absolute right-6 text-white" aria-hidden="true">{[0, 1, 2].map((k) => <span key={k} style={{ animationDelay: `${k * 0.15}s` }}>&rsaquo;</span>)}</span>
          <button type="button" aria-label="Get started" onClick={() => { if (x === 0) finish() }}
            onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
            style={{ transform: `translateX(${x}px)`, transition: start.current == null ? 'transform .25s' : 'none', touchAction: 'none' }}
            className={`absolute left-2 flex h-12 w-12 items-center justify-center rounded-full bg-[#FF4F1A] shadow-[0_8px_18px_-6px_rgba(255,79,26,.9)] ${x === 0 && !leaving ? 'intro-nudge' : ''}`}><ArrowRight className="h-5 w-5" /></button>
        </div>
        <p className="mt-3 text-center text-[12.5px] text-muted">Seen it before? <button type="button" onClick={finish} className="font-bold text-ink">Skip</button></p>
      </div>
    </div>
  )
}
