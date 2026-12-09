import { ArrowLeft } from 'lucide-react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useT } from '../i18n'

/** Go back: to the previous screen in the app, or to the home screen when there is none (opened from a link). */
export function goBack(nav) {
  if ((window.history.state?.idx ?? 0) > 0) nav(-1)
  else nav('/', { replace: true })
}

export default function BackButton({ className = '', label = 'Back', to }) {
  const t = useT()
  const nav = useNavigate()
  const { pathname } = useLocation()
  if (pathname === '/' && !to) return null
  return (
    <button type="button" onClick={() => (to ? nav(to) : goBack(nav))} aria-label={t(label)} title={t(label)}
      className={`inline-flex h-10 w-10 flex-none items-center justify-center rounded-full bg-surface text-ink shadow-card ring-1 ring-black/[.04] transition hover:bg-subtle active:scale-95 dark:ring-line ${className}`}>
      <ArrowLeft className="h-5 w-5" />
    </button>
  )
}
