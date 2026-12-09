import { Link } from 'react-router-dom'
import { MapPinned } from 'lucide-react'

/** Call-to-action shown next to results that warrant a medical visit. */
export default function FindCareCTA({ urgency = 'medium', reason, compact = false }) {
  if (urgency === 'low') return null
  const high = urgency === 'high'
  const to = `/care?specialty=dermatology&reason=${encodeURIComponent(reason || (high ? 'urgent dermatology review advised' : 'dermatology review advised'))}`
  if (compact) {
    return (
      <Link to={to} className={`inline-flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium text-white ${high ? 'bg-red-600 hover:bg-red-700' : 'bg-amber-600 hover:bg-amber-700'}`}>
        <MapPinned className="h-4 w-4" /> Find a dermatologist nearby
      </Link>
    )
  }
  return (
    <div className={`flex flex-wrap items-center gap-4 rounded-xl p-4 ring-1 ${high ? 'bg-red-50 ring-red-200 dark:bg-red-500/10 dark:ring-red-500/20' : 'bg-amber-50 ring-amber-200 dark:bg-amber-500/10 dark:ring-amber-500/20'}`}>
      <div className={`flex h-10 w-10 flex-none items-center justify-center rounded-xl text-white ${high ? 'bg-red-600' : 'bg-amber-500'}`}><MapPinned className="h-5 w-5" /></div>
      <div className="min-w-0 flex-1 text-sm">
        <p className="font-semibold text-ink">{high ? 'See a dermatologist soon' : 'Book a skin check'}</p>
        <p className="text-ink2">Find dermatologists, skin clinics and hospitals near you, with directions and phone numbers.</p>
      </div>
      <Link to={to} className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-sm font-semibold text-white ${high ? 'bg-red-600 hover:bg-red-700' : 'bg-amber-600 hover:bg-amber-700'}`}>Find care nearby</Link>
    </div>
  )
}
