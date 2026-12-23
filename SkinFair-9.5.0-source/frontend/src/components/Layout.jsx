import MovedBanner from './MovedBanner'
import AlertCenter from './AlertCenter'
import DevicePending from './DevicePending'
import { unlockAudio } from '../utils/sound'
import { Suspense, useEffect, useRef, useState } from 'react'
import { useT } from '../i18n'
import { Outlet, useLocation } from 'react-router-dom'
import { addRecent } from '../utils/recents'
import { ChevronLeft, Eye, LogOut } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import { useToast } from '../context/ToastContext'
import { authApi, errorMessage } from '../utils/api'
import ChatWidget from './ChatWidget'
import { isNative } from '../utils/native'
import CommandPalette from './CommandPalette'
import ErrorBoundary from './ErrorBoundary'
import InstallPrompt from './InstallPrompt'
import { IdleLock, OfflineBanner } from './IdleLock'
import BottomNav from './BottomNav'
import UpdateBanner from './UpdateBanner'
import RemoteCamPrompt from './RemoteCamPrompt'
import LocationSharePrompt from './LocationSharePrompt'
import OfflineQueue from './OfflineQueue'
import OfflineBar from './OfflineBar'
import PresentationMode from './PresentationMode'
import NativeIntents from './NativeIntents'
import Onboarding from './Onboarding'
import RoleTour, { tourSeen } from './RoleTour'
import LiveBridge from './LiveBridge'
import Sidebar from './Sidebar'
import Topbar from './Topbar'
import DotField from './DotField'
import { useTheme } from '../context/ThemeContext'
import { Skeleton } from './ui'
import { ALL_NAV } from './nav'
import { clearDot } from '../utils/dots'

const readCollapsed = () => { try { return localStorage.getItem('skinfair_sidebar') === '1' } catch { return false } }

function Breadcrumb() {
  const { pathname } = useLocation()
  const t = useT()
  const current = ALL_NAV.find((n) => (n.end ? pathname === n.to : n.to !== '/' && pathname.startsWith(n.to))) || ALL_NAV[0]
  return (
    <nav aria-label="Breadcrumb" className="no-print mb-4 mt-1 hidden items-center gap-2 text-[15px] lg:flex">
      <span className="text-muted">{t(current.group)}</span>
      <ChevronLeft className="h-4 w-4 text-muted" aria-hidden="true" />
      <span className="font-medium text-ink" aria-current="page">{t(current.label)}</span>
    </nav>
  )
}

/** Shown during a super-admin's read-only "view as" session. */
function ViewAsBanner() {
  const { access, setUser } = useAuth()
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  if (!access.read_only) return null
  const exit = async () => {
    setBusy(true)
    try {
      const d = await authApi.exitImpersonation()
      setUser(d.user)
      window.location.assign('/admin/users')
    } catch (e) { toast.error('Could not exit', errorMessage(e)); setBusy(false) }
  }
  return (
    <div role="status" className="no-print sticky top-0 z-[60] flex flex-wrap items-center justify-center gap-3 bg-amber-500 px-4 py-2 text-sm font-medium text-amber-950">
      <Eye className="h-4 w-4" /> Read-only view as <b>{access.viewing_as}</b>. Changes are blocked.
      <button onClick={exit} disabled={busy} className="inline-flex items-center gap-1.5 rounded-full bg-amber-950 px-3 py-1 text-xs font-semibold text-amber-50 hover:opacity-90">
        <LogOut className="h-3.5 w-3.5" /> Back to my account
      </button>
    </div>
  )
}

export default function Layout() {
  const otaToast = useRef(null)
  otaToast.current = useToast()
  const [open, setOpen] = useState(false)
  const [collapsed, setCollapsed] = useState(readCollapsed)
  const [palette, setPalette] = useState(false)
  // 10.0: the old welcome slides no longer open by themselves (the opening animation replaced them)
  const [intro, setIntro] = useState(false)
  const { pathname } = useLocation()
  const { can, user } = useAuth()
  const [tour, setTour] = useState(false)
  useEffect(() => { if (user?.role && !tourSeen(user.role)) setTour(true) }, [user?.role])
  // 9.11 over-the-air update of the phone app from the clinic's server (used from the next start)
  useEffect(() => {
    if (!user?.id) return
    import('../utils/ota').then(({ checkOta }) => import('../utils/api').then(({ default: api }) =>
      checkOta(api, () => otaToast.current?.success('App update ready', 'The new version starts the next time you open SkinFair.'))))
      .catch(() => {})
  }, [user?.id])
  useEffect(() => { const h = () => setTour(true); window.addEventListener('sf-show-tour', h); return () => window.removeEventListener('sf-show-tour', h) }, [])
  useEffect(() => { unlockAudio() }, [])

  useEffect(() => {
    const h = (e) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setPalette((p) => !p) } }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [])
  const scroller = useRef(null)
  // only the content area scrolls; go back to its top on every page change
  useEffect(() => { scroller.current?.scrollTo(0, 0); setOpen(false); clearDot(pathname) }, [pathname])
  // 10.0 recent items (search box and home): the pages and records opened lately
  useEffect(() => {
    if (!user?.id) return
    const navItem = ALL_NAV.find((n) => n.to !== '/' && pathname === n.to)
    const rec = navItem ? { to: pathname, label: navItem.label }
      : pathname.startsWith('/report/') ? { to: pathname, label: 'Analysis report', kind: 'record' }
        : pathname.startsWith('/skin-analysis/') ? { to: pathname, label: 'Skin photo analysis', kind: 'record' } : null
    if (rec) addRecent(user.id, rec)
  }, [pathname, user?.id])

  const ember = useTheme()?.uiStyle === 'ember'
  const collapse = () => setCollapsed((c) => { try { localStorage.setItem('skinfair_sidebar', c ? '0' : '1') } catch { /* ignore */ } return !c })

  return (
    <div className="app-shell flex h-[100dvh] flex-col overflow-hidden bg-canvas lg:p-4">
      {ember && can('motion_background') && <DotField />}
      <ViewAsBanner />
      {can('update_prompt') && <UpdateBanner />}
      <OfflineBanner />
      <IdleLock />
      <a href="#main" className="sr-only-focusable">Skip to content</a>
      <div className="app-frame relative z-[1] mx-auto flex min-h-0 w-full max-w-[1720px] flex-1 bg-frame lg:gap-5 lg:rounded-[40px] lg:p-4 lg:shadow-card">
        <Sidebar open={open} onClose={() => setOpen(false)} collapsed={collapsed} onCollapse={collapse} />
        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
          <OfflineBar />
          <div className="flex-none px-4 sm:px-6 lg:px-1"><Topbar onMenu={() => setOpen(true)} onSearch={() => setPalette(true)} /></div>
          <div ref={scroller} className="app-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 sm:px-6 lg:px-1 lg:pr-2">
          <Breadcrumb />
          <main id="main" tabIndex={-1} className="pb-[calc(104px+var(--sab,0px))] pt-1 focus:outline-none lg:pb-4 lg:pt-0">
            <ErrorBoundary key={pathname}>
              <Suspense fallback={<div className="space-y-4" aria-busy="true"><Skeleton className="h-9 w-72" /><Skeleton className="h-32" /><Skeleton className="h-80" /></div>}>
                <div key={pathname} className="page-enter"><Outlet /></div>
              </Suspense>
            </ErrorBoundary>
          </main>
          </div>
          <BottomNav onMore={() => setOpen(true)} />
        </div>
      </div>
      <LiveBridge />
      <RemoteCamPrompt />
      <LocationSharePrompt />
      <OfflineQueue />
      <PresentationMode />
      <NativeIntents />
      {intro && <Onboarding onDone={() => setIntro(false)} />}
      {!intro && tour && user?.role && can('onboarding') && <RoleTour role={user.role} onDone={() => setTour(false)} />}
      <CommandPalette open={palette} onClose={() => setPalette(false)} />
      {can('assistant') && !pathname.startsWith('/messages') && <ChatWidget />}
      <AlertCenter />
      {isNative && <MovedBanner />}
      <DevicePending />
      {!isNative && <InstallPrompt />}
    </div>
  )
}
