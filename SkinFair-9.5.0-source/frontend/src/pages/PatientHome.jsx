import { useEffect } from 'react'
import { Link } from 'react-router-dom'
import { holdFixedSize } from '../utils/display'
import { isNative } from '../utils/native'
import WeatherCard from '../components/WeatherCard'
import AnalysisActions from '../components/AnalysisActions'
import { ArrowRight, CalendarCheck, Camera, ClipboardList, MapPinned, ShieldCheck, TrendingUp } from 'lucide-react'
import { Card, Skeleton } from '../components/ui'
import { useAuth } from '../context/AuthContext'
import useAsync from '../hooks/useAsync'
import { historyApi, mediaUrl } from '../utils/api'
import { CLASS_META, timeAgo } from '../utils/classes'
import { useLiveEvent } from '../utils/live'

const DOT = { high: 'bg-red-500', medium: 'bg-amber-500', low: 'bg-emerald-500' }
const WORD = { high: 'See a dermatologist soon', medium: 'Have it checked', low: 'Looks harmless' }

function Action({ to, icon: Icon, title, text, primary }) {
  return (
    <Link to={to} className={`group flex items-center gap-4 rounded-[28px] p-5 transition active:scale-[0.99] sm:p-6 ${primary ? 'ember-hero bg-gradient-to-br from-brand-500 to-brand-700 text-white shadow-glow' : 'bg-surface text-ink shadow-card ring-1 ring-black/[.03] hover:bg-subtle dark:ring-line'}`}>
      <span className={`flex h-14 w-14 flex-none items-center justify-center rounded-2xl ${primary ? 'bg-white/20' : 'bg-accent-soft text-accent'}`}><Icon className="h-7 w-7" /></span>
      <span className="min-w-0 flex-1"><span className="block text-xl font-extrabold tracking-tight">{title}</span><span className={`block text-sm ${primary ? 'text-white/80' : 'text-muted'}`}>{text}</span></span>
      <ArrowRight className="h-6 w-6 flex-none opacity-70 transition group-hover:translate-x-1" />
    </Link>
  )
}

/** Phones: a compact square tile (three in a row) instead of a full-width row. */
function Tile({ to, icon: Icon, title }) {
  return (
    <Link to={to} className="flex flex-col items-center gap-2 rounded-3xl bg-surface px-2 py-4 text-center shadow-card ring-1 ring-black/[.03] transition active:scale-[.97] dark:ring-line">
      <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-accent-soft text-accent"><Icon className="h-5 w-5" /></span>
      <span className="text-[13px] font-bold leading-tight text-ink">{title}</span>
    </Link>
  )
}

/** Home for patients: three big actions, latest results as traffic lights, changed spots first. */
export default function PatientHome() {
  const { user } = useAuth()
  const { data, loading, reload } = useAsync(() => historyApi.list({ page: 1, page_size: 6 }), [])
  useLiveEvent(['prediction.', 'lesion.'], () => reload())
  const items = data?.items || []
  const changed = items.filter((p) => p.change_check?.verdict === 'changed')
  const hour = new Date().getHours()
  // the Android app: the home screen keeps its size (no pinch zoom)
  useEffect(() => { if (!isNative) return undefined; holdFixedSize(true); return () => holdFixedSize(false) }, [])
  return (
    <div className="animate-fadein mx-auto max-w-3xl space-y-6">
      <header>
        <p className="text-sm font-semibold text-muted">{hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening'}</p>
        <h1 className="text-[26px] font-extrabold leading-tight tracking-tight text-ink md:text-[34px]">{user?.full_name?.split(' ')[0] || 'Welcome'}, how is your skin today?</h1>
      </header>
      <div className="grid gap-3">
        {/* phones: the weather is a small icon next to the clock (tap it for the full card) */}
        <div className="hidden md:block"><WeatherCard /></div>
        <Action to="/predict" icon={Camera} title="Check my skin" text="Take or upload a photo of a spot" primary />
        <div className="hidden gap-3 md:grid">
          <Action to="/history" icon={ClipboardList} title="My history" text="Earlier checks and how spots changed" />
          <Action to="/appointments" icon={CalendarCheck} title="My check-ups" text="Book a doctor and message them about a spot" />
          <Action to="/care" icon={MapPinned} title="Find a doctor" text="Dermatologists and clinics near you" />
        </div>
        <div className="grid grid-cols-3 gap-3 md:hidden" data-testid="home-tiles">
          <Tile to="/history" icon={ClipboardList} title="My history" />
          <Tile to="/appointments" icon={CalendarCheck} title="Check-ups" />
          <Tile to="/care" icon={MapPinned} title="Find a doctor" />
        </div>
      </div>
      {changed.length > 0 && (
        <Link to={`/timeline?patient=${encodeURIComponent(changed[0].patient_ref || '')}`} className="flex items-start gap-3 rounded-3xl bg-red-50 p-4 text-red-900 ring-1 ring-red-200 dark:bg-red-500/10 dark:text-red-100 dark:ring-red-500/20">
          <TrendingUp className="mt-0.5 h-5 w-5 flex-none" />
          <span><b>A spot has changed</b> ({changed[0].change_check.findings.join(', ').toLowerCase()}). Please have it checked by a dermatologist.</span>
        </Link>
      )}
      <section>
        <h2 className="mb-3 text-lg font-extrabold text-ink">Latest checks</h2>
        {loading && !data ? <Skeleton className="h-28 rounded-3xl" /> : !items.length ? (
          <Card className="p-6 text-center">
            <p className="text-base font-bold text-ink">No checks yet</p>
            <p className="mt-1 text-sm text-muted">Tap <b>Check my skin</b> and take a close, sharp photo of the spot in daylight.</p>
          </Card>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            {items.map((p) => {
              const risk = p.risk_level || CLASS_META[p.predicted_class]?.risk || 'low'
              return (
                <div key={p.id} className="rounded-3xl bg-surface p-3 shadow-card ring-1 ring-black/[.03] dark:ring-line">
                <Link to={`/report/${p.id}`} className="flex items-center gap-3">
                  <img src={mediaUrl(p.image_url)} alt="" className="h-16 w-16 flex-none rounded-2xl object-cover" loading="lazy" />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5 text-xs font-bold text-ink2"><span className={`h-2.5 w-2.5 rounded-full ${DOT[risk]}`} />{WORD[risk]}</span>
                    <span className="block truncate text-[15px] font-bold text-ink">{CLASS_META[p.predicted_class]?.name}</span>
                    <span className="block text-xs text-muted">{[p.lesion_site, timeAgo(p.created_at)].filter(Boolean).join(' · ')}</span>
                  </span>
                </Link>
                <AnalysisActions id={p.id} ownerId={p.owner_id} className="mt-3" />
                </div>
              )
            })}
          </div>
        )}
      </section>
      <Card className="flex gap-3 p-5">
        <ShieldCheck className="h-6 w-6 flex-none text-accent" />
        <div className="text-sm text-ink2"><p className="font-bold text-ink">Check your skin once a month</p>
          <p className="mt-1">Look for the <b>ABCDE</b> signs: <b>A</b>symmetry, irregular <b>B</b>order, several <b>C</b>olours, <b>D</b>iameter over 6 mm, and <b>E</b>volving (changing). SkinFair supports, but does not replace, a doctor.</p></div>
      </Card>
    </div>
  )
}
