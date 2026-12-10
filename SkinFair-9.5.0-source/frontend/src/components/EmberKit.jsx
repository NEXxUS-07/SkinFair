import { Link } from 'react-router-dom'
import { ArrowDownRight, ArrowUpRight } from 'lucide-react'
import { useTheme } from '../context/ThemeContext'

/* The Ember phone kit: dot-matrix charts, dial, dot progress, toggles, black cards and quick-action tiles.
   Pure SVG/CSS, no chart library: cheap to draw on phones. */

export const EMBER = '#FF4F1A'

/** A number with its decimals in grey: 85.3% -> "85" + ".3%" */
export function BigNum({ value, decimals = 0, suffix = '', className = '' }) {
  if (value == null || Number.isNaN(value)) return <span className={className}>—</span>
  const [a, b] = Number(value).toFixed(decimals).split('.')
  return (
    <span className={`tabular-nums ${className}`}>
      {Number(a).toLocaleString()}<span className="opacity-40">{b ? `.${b}` : ''}{suffix}</span>
    </span>
  )
}

/** A trend chip: "↗ +2.4% this week" (orange on dark, or a white chip on light). */
export function TrendChip({ value, label, dark = false }) {
  const up = (value ?? 0) >= 0
  const Icon = up ? ArrowUpRight : ArrowDownRight
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11.5px] font-semibold ${dark ? 'bg-[#FF4F1A]/15 text-[#FF7A4D] ring-1 ring-[#FF4F1A]/25' : 'bg-white text-ink shadow-sm dark:bg-white/10'}`}>
      <Icon className={`h-3.5 w-3.5 ${dark ? '' : 'text-[#FF4F1A]'}`} />{label}
    </span>
  )
}

/** The orange on/off switch. */
export function Toggle({ on, onChange, label, dark = false }) {
  return (
    <button type="button" role="switch" aria-checked={!!on} aria-label={label} onClick={(e) => { e.preventDefault(); e.stopPropagation(); onChange?.(!on) }}
      className={`relative inline-flex h-7 w-12 flex-none items-center rounded-full p-0.5 transition ${on ? 'bg-[#FF4F1A]' : dark ? 'bg-white/20' : 'bg-black/15 dark:bg-white/20'}`}>
      <span className={`h-6 w-6 rounded-full bg-white shadow transition-transform ${on ? 'translate-x-5' : ''}`} />
    </button>
  )
}

/** A row of small dots, the first `value` share filled: the savings-goal bar of the reference. */
export function DotProgress({ value = 0, n = 22, dark = false }) {
  const k = Math.round(Math.max(0, Math.min(1, value)) * n)
  return (
    <div className="flex items-center justify-between gap-[3px]" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(value * 100)}>
      {Array.from({ length: n }, (_, i) => (
        <span key={i} className={`h-[5px] w-[5px] rounded-full ${i < k ? (dark ? 'bg-white' : 'bg-ink') : dark ? 'bg-white/20' : 'bg-black/15 dark:bg-white/15'}`} />
      ))}
    </div>
  )
}

/** A round dial of ticks (the "Budget" gauge): ticks up to `value` are dark, the last one orange, a black hub in the
 *  middle with an icon. */
export function Dial({ value = 0, size = 150, icon: Icon, ticks = 60 }) {
  const k = Math.round(Math.max(0, Math.min(1, value)) * ticks)
  const r = size / 2
  return (
    <div className="relative" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        {Array.from({ length: ticks }, (_, i) => {
          const a = (i / ticks) * Math.PI * 2 - Math.PI / 2
          const long = i % 5 === 0
          const r1 = r - 4, r2 = r - (long ? 14 : 10)
          const c = i === k - 1 ? EMBER : i < k ? 'currentColor' : 'rgb(var(--line))'
          return <line key={i} x1={r + r1 * Math.cos(a)} y1={r + r1 * Math.sin(a)} x2={r + r2 * Math.cos(a)} y2={r + r2 * Math.sin(a)} stroke={c} strokeWidth={long ? 2.2 : 1.6} strokeLinecap="round" />
        })}
      </svg>
      <div className="absolute inset-0 flex items-center justify-center">
        <span className="flex h-[44%] w-[44%] items-center justify-center rounded-full bg-[#111] text-[#FF4F1A] shadow-[0_10px_24px_-10px_rgba(0,0,0,.7)] dark:bg-black">
          {Icon && <Icon className="h-1/2 w-1/2" />}
        </span>
      </div>
    </div>
  )
}

/** Dot-matrix bar chart: one column of dots per day; the picked day is orange with a black value pill above. */
export function DotBars({ data, pick, onPick, rows = 11, format = (v) => v }) {
  const max = Math.max(1, ...data.map((d) => d.value))
  return (
    <div className="relative pt-9">
      <div className="flex items-end justify-between gap-1">
        {data.map((d, i) => {
          const filled = d.value > 0 ? Math.max(1, Math.round((d.value / max) * rows)) : 0
          const on = i === pick
          return (
            <button key={d.key || i} type="button" onClick={() => onPick?.(i)} className="relative flex flex-1 flex-col items-center gap-2" aria-label={`${d.label}: ${format(d.value)}`} aria-pressed={on}>
              {on && <span className="absolute -top-9 whitespace-nowrap rounded-full bg-[#111] px-2.5 py-1 text-[11px] font-bold text-white shadow dark:bg-white dark:text-black">{format(d.value)}</span>}
              <span className="grid grid-cols-2 gap-[3px]">
                {Array.from({ length: rows }, (_, r) => rows - 1 - r).flatMap((r) => [0, 1].map((c) => (
                  <span key={`${r}-${c}`} className={`h-[7px] w-[7px] rounded-full ${r < filled ? (on ? 'bg-[#FF4F1A]' : 'bg-ink') : 'bg-black/[.07] dark:bg-white/[.08]'}`} />
                )))}
              </span>
              <span className={`text-[11px] ${on ? 'font-bold text-ink' : 'text-muted'}`}>{d.label}</span>
            </button>
          )
        })}
      </div>
    </div>
  )
}

/** Two-tone heading: "Spending" in black, "this week" in grey underneath. */
export function TwoTone({ a, b, className = '' }) {
  return (
    <h2 className={`text-[28px] font-extrabold leading-[1.02] tracking-[-0.03em] text-ink ${className}`}>
      {a}<span className="block text-black/30 dark:text-white/35">{b}</span>
    </h2>
  )
}

/** Black pill toggle ("Expense | Income"). */
export function PillToggle({ value, onChange, options }) {
  return (
    <div className="grid rounded-full bg-black/[.06] p-1 dark:bg-white/10" style={{ gridTemplateColumns: `repeat(${options.length}, 1fr)` }} role="tablist">
      {options.map(([k, l]) => (
        <button key={k} type="button" role="tab" aria-selected={value === k} onClick={() => onChange(k)}
          className={`h-10 rounded-full text-sm font-semibold transition ${value === k ? 'bg-[#111] text-white shadow dark:bg-white dark:text-black' : 'text-muted'}`}>{l}</button>
      ))}
    </div>
  )
}

/** Quick-action tile: a white circle icon (orange for the main one) on a soft rounded tile, the label below. */
export function QuickAction({ to, onClick, icon: Icon, label, primary = false, badge }) {
  const inner = (
    <>
      <span className={`relative flex h-11 w-11 items-center justify-center rounded-full ${primary ? 'bg-[#FF4F1A] text-white shadow-[0_8px_18px_-6px_rgba(255,79,26,.8)]' : 'bg-white text-ink shadow-sm dark:bg-white/10'}`}>
        <Icon className="h-5 w-5" />
        {badge > 0 && <span className="absolute -right-1 -top-1 min-w-[18px] rounded-full bg-[#FF4F1A] px-1 text-center text-[10px] font-bold leading-[18px] text-white ring-2 ring-[rgb(var(--canvas))]">{badge > 9 ? '9+' : badge}</span>}
      </span>
      <span className="text-[12.5px] font-semibold text-ink">{label}</span>
    </>
  )
  const cls = 'flex flex-col items-center gap-2 rounded-[24px] bg-gradient-to-b from-white/70 to-white/30 py-3.5 shadow-[0_1px_2px_rgba(0,0,0,.04),inset_0_1px_0_rgba(255,255,255,.9)] ring-1 ring-black/[.04] transition active:scale-[.96] dark:from-white/[.06] dark:to-white/[.02] dark:ring-white/[.06]'
  return to ? <Link to={to} className={cls}>{inner}</Link> : <button type="button" onClick={onClick} className={cls}>{inner}</button>
}

/** The white rounded card of the kit. */
export function ECard({ className = '', children, dark = false, ...p }) {
  return (
    <div className={`rounded-[28px] p-4 ${dark ? 'bg-[#0d0d0d] text-white shadow-[0_22px_40px_-24px_rgba(0,0,0,.8)] dark:bg-[#1c1c1f]' : 'bg-white shadow-[0_1px_2px_rgba(0,0,0,.04),0_10px_30px_-20px_rgba(0,0,0,.25)] dark:bg-[rgb(var(--surface))]'} ${className}`} {...p}>
      {children}
    </div>
  )
}

/** Small grey caption used on cards ("Savings goal", "Total balance"). */
export const Caption = ({ children, dark = false, className = '' }) => (
  <p className={`text-[12px] font-medium ${dark ? 'text-white/55' : 'text-muted'} ${className}`}>{children}</p>
)

/** A black card bar list ("Top categories"): label, value and an orange bar on a dark track. */
export function BarList({ items }) {
  return (
    <ul className="space-y-3.5">
      {items.map(({ label, value, total, right }) => (
        <li key={label}>
          <div className="flex items-baseline justify-between text-[13px]"><span className="font-semibold">{label}</span><span className="tabular-nums"><b>{right ?? value}</b>{right == null && <span className="text-white/45"> / {total}</span>}</span></div>
          <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-white/10"><div className="h-full rounded-full bg-[#FF4F1A]" style={{ width: `${Math.min(100, total ? (value / total) * 100 : 0)}%` }} /></div>
        </li>
      ))}
    </ul>
  )
}

/** Dot-matrix art: draws text from a 5x7 font as black and orange dots on a faint dot grid (the welcome card). */
const GLYPHS = {
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
}
export function DotArt({ text = 'SF', size = 9, className = '', animate = false, delay = 0 }) {
  const cols = text.length * 6 - 1
  return (
    <svg viewBox={`0 0 ${cols * size} ${7 * size}`} className={className} aria-hidden="true">
      {[...text].flatMap((ch, gi) => (GLYPHS[ch] || GLYPHS.O).flatMap((row, r) => [...row].map((b, c) => {
        const x = (gi * 6 + c) * size + size / 2, y = r * size + size / 2
        const anim = animate ? { className: 'intro-dot', style: { animationDelay: `${delay + (b === '1' ? 300 : 0) + ((gi * 6 + c) * 34 + r * 22)}ms` } } : {}
        return <circle key={`${gi}-${r}-${c}`} cx={x} cy={y} r={b === '1' ? size * 0.4 : size * 0.12} fill={b === '1' ? (gi % 2 ? EMBER : 'currentColor') : 'rgb(var(--line))'} {...anim} />
      })))}
    </svg>
  )
}

/** A page's black summary card in the new look (only shown in that look): caption, big number, chips and a dot row. */
export function EmberSummary({ caption, value, chips = [], share, children, testid = 'ember-summary' }) {
  const look = useTheme()?.uiStyle
  if (look !== 'ember') return null
  return (
    <ECard dark className="relative mb-4 overflow-hidden !p-5" data-testid={testid}>
      <div className="pointer-events-none absolute -right-16 -top-20 h-56 w-56 rounded-full bg-[#FF4F1A]/25 blur-3xl" />
      <Caption dark className="relative">{caption}</Caption>
      <p className="relative mt-1 text-[40px] font-extrabold leading-none tracking-tight"><BigNum value={value ?? 0} /></p>
      {share != null && <div className="relative mt-3"><DotProgress value={share} n={26} dark /></div>}
      {chips.length > 0 && (
        <div className="relative mt-4 flex flex-wrap gap-2">
          {chips.map(([label, n, dot]) => (
            <span key={label} className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1 text-[12px] font-semibold ring-1 ring-white/10">
              {dot && <span className={`h-1.5 w-1.5 rounded-full ${dot}`} />}{label}<b className="tabular-nums">{n ?? 0}</b>
            </span>
          ))}
        </div>
      )}
      {children}
    </ECard>
  )
}
