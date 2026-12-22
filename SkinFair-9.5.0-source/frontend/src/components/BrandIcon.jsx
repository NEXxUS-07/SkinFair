import { useId } from 'react'

/* 9.11 brand icon (scripts/make_icons_911.py draws the same thing for the app icons): an ember-orange tile, the
   white loop, and the SkinFair mark at the top left. */
const LOOP = 'M144.7 742.6A382 200 -41 1 0 721.3 241.4A382 200 -41 1 0 144.7 742.6ZM448.3 370.7A298 128 42.5 1 0 887.7 773.3A298 128 42.5 1 0 448.3 370.7Z'

export default function BrandIcon({ className = 'h-9 w-9', title }) {
  const p = useId().replace(/:/g, '')
  return (
    <svg viewBox="0 0 1024 1024" className={className} role={title ? 'img' : undefined} aria-label={title} aria-hidden={title ? undefined : true}>
      <defs>
        <linearGradient id={`${p}t`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#FF7A4D" /><stop offset=".5" stopColor="#F2551F" /><stop offset="1" stopColor="#C63A0B" /></linearGradient>
        <linearGradient id={`${p}w`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#FFFFFF" /><stop offset=".6" stopColor="#F2F4F8" /><stop offset="1" stopColor="#C5CDD9" /></linearGradient>
        <radialGradient id={`${p}s`} cx=".5" cy=".28" r=".65"><stop offset="0" stopColor="#fff" stopOpacity=".14" /><stop offset="1" stopColor="#fff" stopOpacity="0" /></radialGradient>
        <clipPath id={`${p}c`}><rect width="1024" height="1024" rx="230" /></clipPath>
      </defs>
      <g clipPath={`url(#${p}c)`}>
        <rect width="1024" height="1024" fill={`url(#${p}t)`} />
        <rect width="1024" height="1024" fill={`url(#${p}s)`} />
        <g transform="translate(512 512) scale(0.99) translate(-510.5 -497)"><path fillRule="evenodd" fill={`url(#${p}w)`} d={LOOP} /></g>
        <g transform="translate(118 132) scale(1.75)" fill={`url(#${p}w)`} stroke={`url(#${p}w)`} strokeWidth="1.6" strokeLinejoin="round">
          <path d="M46.2 0.9 L0.0 38.7 L0.0 52.8 L32.7 27.0 L33.0 44.7 L46.2 54.7 Z" /><path d="M99.7 0.0 L65.7 27.0 L65.1 11.0 L51.6 0.3 L51.6 53.1 L99.7 15.4 Z" />
        </g>
      </g>
      <rect x="7" y="7" width="1010" height="1010" rx="224" fill="none" stroke="#fff" strokeOpacity=".28" strokeWidth="10" />
    </svg>
  )
}
