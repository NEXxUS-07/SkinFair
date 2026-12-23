import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Box, FlaskConical, ScanSearch, Smile, X } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import { clearRecents, getRecents } from '../utils/recents'
import { vibrate } from '../utils/sound'

// 10.1 home: app-style "live" icons that show what each tool does (scan line, blinking face, bubbling flask,
// turning cube), and the recent pages as chips that wrap onto new lines.
const TOOLS = [
  ['/predict', 'Check a spot', ScanSearch, null, 'hq-b', 'scan'],
  ['/face', 'Face check', Smile, 'face_check', 'hq-p', 'blink'],
  ['/products', 'Product checker', FlaskConical, 'ingredient_check', 'hq-g', 'bubbles'],
  ['/scan-3d', '3D scan', Box, 'scan_3d', 'hq-v', 'spin'],
]
const TONE = { '/predict': 'hq-b', '/face': 'hq-p', '/products': 'hq-g', '/scan-3d': 'hq-v', '/checks': 'hq-g', '/messages': 'hq-b', '/results': 'hq-b', '/history': 'hq-v' }

function Live({ kind }) {
  if (kind === 'scan') return <i className="hq-scan" aria-hidden="true" />
  if (kind === 'bubbles') return <>{[0, 1, 2].map((n) => <i key={n} className="hq-bub" style={{ '--n': n }} aria-hidden="true" />)}</>
  return null
}

export default function HomeQuick({ className = '' }) {
  const { user, can } = useAuth()
  const [recent, setRecent] = useState(() => getRecents(user?.id))
  useEffect(() => {
    const on = () => setRecent(getRecents(user?.id))
    on(); window.addEventListener('sf-recents', on)
    return () => window.removeEventListener('sf-recents', on)
  }, [user?.id])
  const tools = TOOLS.filter(([, , , f]) => !f || can?.(f) !== false)
  return (
    <div className={`min-w-0 ${className}`} data-testid="home-quick">
      <div className="grid gap-1" style={{ gridTemplateColumns: `repeat(${Math.max(tools.length, 1)}, minmax(0, 1fr))` }}>
        {tools.map(([to, label, Icon, , tone, kind], i) => (
          <Link key={to} to={to} onClick={() => vibrate(8)} style={{ '--i': i }} className="hq-app group flex min-w-0 flex-col items-center gap-2 rounded-2xl py-1 text-center">
            <span className={`hq-icon ${tone}`}>
              <Live kind={kind} />
              <Icon className={`hq-glyph ${kind === 'blink' ? 'hq-blink' : ''} ${kind === 'spin' ? 'hq-spin' : ''}`} strokeWidth={2.2} />
            </span>
            <span className="line-clamp-2 text-[12.5px] font-extrabold leading-[1.15] text-ink">{label}</span>
          </Link>
        ))}
      </div>
      {recent.length > 0 && (
        <div className="mt-4 flex items-center gap-2" aria-label="Recent">
          <div className="hq-recent no-scrollbar -my-1 flex min-w-0 flex-1 items-center gap-2 overflow-x-auto overscroll-x-contain py-1 pr-6">
            {recent.slice(0, 8).map((r) => (
              <Link key={r.to} to={r.to} className="press flex flex-none items-center gap-1.5 rounded-full bg-surface py-1 pl-1 pr-2.5 text-[12.5px] font-bold text-ink ring-1 ring-line">
                <span className={`hq-dot ${TONE[r.to.split('?')[0].replace(/\/[0-9a-f-]{8,}.*$/, '')] || 'hq-n'}`} aria-hidden="true" />
                <span className="max-w-[9.5rem] truncate">{r.label}</span>
              </Link>
            ))}
          </div>
          <button type="button" onClick={() => clearRecents(user?.id)} aria-label="Clear recent" title="Clear recent"
            className="press flex h-7 w-7 flex-none items-center justify-center rounded-full bg-surface text-muted ring-1 ring-line" data-testid="recent-clear">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
    </div>
  )
}
