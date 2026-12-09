import { useEffect, useState } from 'react'
import { useT } from '../i18n'
import { Link, NavLink } from 'react-router-dom'
import { ChevronsLeft, ChevronsRight, Share2, X } from 'lucide-react'
import { shareApp } from '../utils/shareApp'
import { useToast } from '../context/ToastContext'
import { useAuth } from '../context/AuthContext'
import useAsync from '../hooks/useAsync'
import { metricsApi } from '../utils/api'
import Avatar from './Avatar'
import Logo, { LogoMark } from './Logo'
import { NAV_GROUPS, visibleNav } from './nav'
import { roleLabel } from '../utils/roles'
import { useUnread } from '../utils/unread'
import { dotClass, useDots } from '../utils/dots'

const PROMO_KEY = 'skinfair_promo_v2'
const readPromo = () => { try { return localStorage.getItem(PROMO_KEY) !== 'hidden' } catch { return true } }

function UpdateCard({ onClose, online }) {
  return (
    <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-brand-50 via-white to-lime-300/20 p-4 ring-1 ring-black/[.03] dark:from-brand-950 dark:via-surface dark:to-surface dark:ring-line">
      {/* decorative swirl (reference: green ribbon) */}
      <div aria-hidden="true" className="pointer-events-none absolute -right-10 -top-10 h-36 w-36 rounded-full opacity-90"
        style={{ background: 'conic-gradient(from 200deg, #0f5130, #22c55e, #a7f3d0, #157f46, #0f5130)', filter: 'blur(1px)', maskImage: 'radial-gradient(circle, transparent 38%, #000 40%, #000 62%, transparent 64%)', WebkitMaskImage: 'radial-gradient(circle, transparent 38%, #000 40%, #000 62%, transparent 64%)' }} />
      <button onClick={onClose} aria-label="Dismiss AI update card"
        className="absolute right-3 top-3 z-10 flex h-8 w-8 items-center justify-center rounded-full bg-brand-500 text-white shadow-glow hover:bg-brand-600">
        <X className="h-4 w-4" />
      </button>
      <p className="relative max-w-[9rem] text-xl font-medium leading-tight text-ink">AI Model Update</p>
      <div className="relative mt-4 rounded-2xl bg-white/60 p-3 backdrop-blur dark:bg-white/5">
        <p className="text-sm font-semibold text-ink">Combined model v3</p>
        <p className="mt-1 text-xs leading-relaxed text-ink2">All models tuned together: 77.4% balanced accuracy and 73.5% of melanomas found on test photos.</p>
        <svg viewBox="0 0 120 34" className="mt-2 h-9 w-full" aria-hidden="true">
          <polyline fill="none" stroke="#C9C02A" strokeWidth="1.2" strokeDasharray="2 2" points="0,28 14,24 26,27 40,22 52,25 66,19 80,22 94,15 108,18 120,12" />
          <polyline fill="none" style={{ stroke: 'rgb(var(--brand-500))' }} strokeWidth="1.8" points="0,30 14,27 26,29 40,20 52,23 66,12 80,16 94,8 108,11 120,4" />
        </svg>
      </div>
      <Link to="/model" className="relative mt-3 flex h-11 items-center justify-center rounded-2xl bg-ink text-sm font-medium text-surface transition hover:opacity-90">
        {online ? 'View model card' : 'Check model status'}
      </Link>
    </div>
  )
}

export default function Sidebar({ open, onClose, collapsed, onCollapse }) {
  const { user, can } = useAuth()
  const t = useT()
  const unread = useUnread()
  const dots = useDots()
  const toast = useToast()
  const health = useAsync(() => metricsApi.health(), [])
  const online = health.data?.classifier
  const warming = health.data?.status === 'loading'
  useEffect(() => { if (!warming) return undefined; const t = setTimeout(health.reload, 3000); return () => clearTimeout(t) }, [warming, health.data]) // eslint-disable-line react-hooks/exhaustive-deps
  const [promo, setPromo] = useState(readPromo)
  const hidePromo = () => { setPromo(false); try { localStorage.setItem(PROMO_KEY, 'hidden') } catch { /* ignore */ } }
  const hideLg = collapsed ? 'lg:hidden' : ''

  return (
    <>
      <div className={`fixed inset-0 z-[35] bg-black/40 backdrop-blur-sm transition-opacity lg:hidden ${open ? 'opacity-100' : 'pointer-events-none opacity-0'}`} onClick={onClose} aria-hidden="true" />
      <aside aria-label="Main navigation"
        className={`ios-drawer no-print fixed inset-y-0 left-0 z-40 flex w-[290px] flex-col bg-surface transition-all duration-300 lg:static lg:z-auto lg:h-full lg:rounded-4xl lg:shadow-card lg:ring-1 lg:ring-black/[.03] dark:lg:ring-line ${collapsed ? 'lg:w-[88px]' : 'lg:w-[290px]'} ${open ? 'translate-x-0 shadow-pop' : '-translate-x-full lg:translate-x-0'}`}>
        <div className={`flex h-20 flex-none items-center justify-between px-6 ${collapsed ? 'lg:justify-center lg:px-0' : ''}`}>
          <Link to="/" className={hideLg} aria-label="SkinFair home"><Logo /></Link>
          {collapsed && <Link to="/" className="hidden lg:block" aria-label="SkinFair home"><LogoMark /></Link>}
          <button onClick={onClose} className="icon-btn h-9 w-9 lg:hidden" aria-label="Close menu"><X className="h-5 w-5" /></button>
        </div>

        <nav className="flex-1 space-y-5 overflow-y-auto px-4 pb-4 pt-2">
          {NAV_GROUPS.map((g) => {
            const items = visibleNav(g.items, user, can)
            if (!items.length) return null
            return (
              <div key={g.label}>
                <p className={`mb-1.5 px-4 text-[11px] font-bold uppercase tracking-wider text-muted/80 ${hideLg}`}>{t(g.label)}</p>
                <ul className="space-y-0.5">
                  {items.map(({ to, label, icon: Icon, end, badge }) => (
                    <li key={to}>
                      <NavLink to={to} end={end} onClick={onClose} title={collapsed ? label : undefined}
                        className={({ isActive }) => `flex items-center gap-3.5 rounded-2xl px-4 py-2.5 text-[15px] font-semibold transition-colors ${collapsed ? 'lg:justify-center lg:px-0' : ''} ${
                          isActive ? 'bg-subtle font-semibold text-ink' : 'text-ink2/80 hover:bg-subtle/70 hover:text-ink'}`}>
                        {({ isActive }) => (
                          <>
                            <span className="relative flex-none">
                              <Icon className={`h-5 w-5 flex-none ${isActive ? 'text-ink' : ''}`} strokeWidth={isActive ? 2.2 : 1.7} />
                              {dots.includes(to) && !isActive && <span data-testid={`dot-${to}`} aria-label="New" className={`absolute -right-1 -top-1 ${dotClass}`} />}
                            </span>
                            <span className={`flex-1 ${hideLg}`}>{t(label)}</span>
                            {badge === 'messages' && unread.dm > 0 && <span className={`flex h-5 min-w-5 items-center justify-center rounded-full bg-red-500 px-1.5 text-[11px] font-bold text-white ${hideLg}`}>{unread.dm > 9 ? '9+' : unread.dm}</span>}
                          </>
                        )}
                      </NavLink>
                    </li>
                  ))}
                </ul>
              </div>
            )
          })}
        </nav>

        <div className={`flex-none space-y-3 p-4 ${collapsed ? 'lg:px-3' : ''}`}>
          <Link to="/profile" className={`flex items-center gap-3 rounded-2xl px-2 py-1.5 transition hover:bg-subtle ${collapsed ? 'lg:justify-center lg:px-0' : ''}`}>
            <div className="relative">
              <Avatar name={user?.full_name} src={user?.avatar_url} size="h-12 w-12" />
              <span title={online ? 'Models online' : 'Models offline'}
                className={`absolute bottom-0 right-0 h-3 w-3 rounded-full ring-2 ring-surface ${online ? 'bg-brand-500' : health.loading || warming ? 'bg-amber-400' : 'bg-red-500'}`} />
            </div>
            <div className={`min-w-0 ${hideLg}`}>
              <p className="truncate text-[15px] font-medium text-ink">{user?.full_name}</p>
              <p className="truncate text-xs text-muted">ID: {user?.id?.slice(0, 8)} · <span>{roleLabel(user?.role)}</span></p>
            </div>
          </Link>
          {can('share_app') && <button type="button" data-testid="sidebar-share-app" onClick={async () => { if (await shareApp() === 'copied') toast.success('App link copied', 'Paste it in WhatsApp, SMS or e-mail.') }}
            className={`flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-[#FF4F1A] to-rose-500 py-2.5 text-sm font-bold text-white shadow-button transition active:scale-[.98] ${collapsed ? 'lg:hidden' : ''}`}>
            <Share2 className="h-4 w-4" /> Share the app
          </button>}
          {promo && !collapsed && <div className="[@media(max-height:1080px)]:hidden"><UpdateCard onClose={hidePromo} online={online} /></div>}
          <button onClick={onCollapse} className="hidden w-full items-center justify-center gap-2 rounded-xl py-1.5 text-xs font-medium text-muted hover:bg-subtle hover:text-ink lg:flex"
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}>
            {collapsed ? <ChevronsRight className="h-4 w-4" /> : <><ChevronsLeft className="h-4 w-4" /> {t('Collapse')}</>}
          </button>
        </div>
      </aside>
    </>
  )
}
