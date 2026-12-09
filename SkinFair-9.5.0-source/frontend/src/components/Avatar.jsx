import { mediaUrl } from '../utils/api'

export const initials = (n) => n?.split(' ').filter((p) => !/^(dr|prof)\.?$/i.test(p)).map((p) => p[0]).slice(0, 2).join('').toUpperCase() || '?'

const PALETTE = [['#22C55E', '#157F46'], ['#E9E46B', '#9A9314'], ['#60A5FA', '#1D4ED8'], ['#F472B6', '#BE185D'], ['#FBBF24', '#B45309']]

export default function Avatar({ name, src, size = 'h-11 w-11', className = '' }) {
  if (src) {
    return <img src={mediaUrl(src)} alt="" aria-hidden="true" className={`flex-none rounded-full object-cover ring-2 ring-surface ${size} ${className}`} />
  }
  const h = [...(name || '')].reduce((a, c) => a + c.charCodeAt(0), 0)
  const [a, b] = PALETTE[h % PALETTE.length]
  return (
    <div aria-hidden="true" className={`flex flex-none items-center justify-center rounded-full text-sm font-bold text-white ring-2 ring-surface ${size} ${className}`}
      style={{ background: `linear-gradient(135deg, ${a}, ${b})` }}>
      {initials(name)}
    </div>
  )
}
