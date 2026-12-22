import BrandIcon from './BrandIcon'
export function LogoMark({ className = 'h-9 w-9' }) {
  // 9.11: the app icon itself (ember tile, white loop, SkinFair mark); it reads on light and dark backgrounds
  return (
    <span className={`relative flex flex-none overflow-hidden rounded-[22.5%] shadow-[0_6px_16px_-6px_rgba(198,58,11,.55)] ${className}`}>
      <BrandIcon className="h-full w-full" />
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
