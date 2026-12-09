import { NexxusMark } from './Nexxus'
/** App logo: the mark centred on a rounded tile, like the app icon. Follows the appearance: a dark tile on the light
 *  theme and a light tile on the dark theme (``light`` = a white tile for dark backgrounds). */
export function LogoMark({ className = 'h-9 w-9', light = false }) {
  return (
    <span className={`relative flex flex-none items-center justify-center rounded-[28%] shadow-[0_6px_16px_-6px_rgba(0,0,0,.45)] ring-1 ring-inset ${
      light ? 'bg-white ring-black/5' : 'bg-ink ring-white/10'} ${className}`}>
      <NexxusMark className={`mt-[8%] h-auto w-[60%] ${light ? 'text-black' : 'text-surface'}`} />
      {/* medical cross: marks it as a health app */}
      <svg viewBox="0 0 10 10" aria-hidden="true" className="absolute right-[13%] top-[11%] h-[24%] w-[24%]">
        <path d="M3.6 0.4h2.8v3.2h3.2v2.8H6.4v3.2H3.6V6.4H0.4V3.6h3.2z" fill="#22C55E" />
      </svg>
    </span>
  )
}

export default function Logo({ light = false, compact = false }) {
  return (
    <div className="flex items-center gap-2.5">
      <LogoMark light={light} className="h-10 w-10" />
      {!compact && (
        <div className="leading-none">
          <p className={`text-[21px] font-semibold leading-tight tracking-tight ${light ? 'text-white' : 'text-ink'}`}>
            SkinFair
          </p>
        </div>
      )}
    </div>
  )
}

/** Kept for older imports: the logo is the mark itself now. */
export function Company() { return null }
