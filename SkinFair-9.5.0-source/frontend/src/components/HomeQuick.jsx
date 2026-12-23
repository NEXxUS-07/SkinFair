import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Box, Clock, FlaskConical, ScanSearch, Smile } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import { getRecents } from '../utils/recents'

const TOOLS = [
  ['/predict', 'Check a spot', ScanSearch, null, 'from-[#2F5BFF] to-[#1B2846]'],
  ['/face', 'Face check', Smile, 'face_check', 'from-[#F472B6] to-[#9D174D]'],
  ['/products', 'Product checker', FlaskConical, 'ingredient_check', 'from-[#34D399] to-[#065F46]'],
  ['/scan-3d', '3D scan', Box, 'scan_3d', 'from-[#A78BFA] to-[#4C1D95]'],
]

/** 10.0 home: one tap to each tool, and the pages and records opened lately. */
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
    <div className={`min-w-0 space-y-3 ${className}`} data-testid="home-quick">
      <div className="-mx-1 flex snap-x gap-2.5 overflow-x-auto px-1 pb-1 md:mx-0 md:grid md:grid-cols-4 md:overflow-visible md:px-0 xl:grid-cols-2">
        {tools.map(([to, label, Icon, , grad], i) => (
          <Link key={to} to={to} style={{ '--i': i }} className={`hq-tile press flex w-[104px] min-w-0 flex-none snap-start md:w-auto xl:flex-row xl:items-center xl:justify-start xl:gap-2 xl:rounded-2xl xl:px-2.5 xl:py-2 flex-col justify-between rounded-[22px] bg-gradient-to-br ${grad} p-3 text-white shadow-sm`}>
            <Icon className="h-6 w-6 flex-none xl:h-5 xl:w-5" />
            <span className="mt-5 line-clamp-2 text-[13px] font-bold leading-tight xl:mt-0 xl:text-[12px]">{label}</span>
          </Link>
        ))}
      </div>
      {recent.length > 0 && (
        <div className="flex items-center gap-2 overflow-x-auto pb-1" aria-label="Recent">
          <Clock className="h-4 w-4 flex-none text-muted" aria-hidden="true" />
          {recent.slice(0, 6).map((r) => (
            <Link key={r.to} to={r.to} className="press flex-none rounded-full bg-surface px-3 py-1.5 text-[12.5px] font-semibold text-ink2 ring-1 ring-line">{r.label}</Link>
          ))}
        </div>
      )}
    </div>
  )
}
