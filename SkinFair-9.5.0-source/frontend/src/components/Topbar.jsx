import WeatherChip from './WeatherChip'
import { useEffect, useRef, useState } from 'react'
import { useT } from '../i18n'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { LogoMark } from './Logo'
import { ALL_NAV } from './nav'
import { dotClass, useDots } from '../utils/dots'
import { liveState, onLiveState } from '../utils/live'
import { ShieldHalf, UserCheck, Users } from 'lucide-react'
import { useLiveEvent } from '../utils/live'
import { useUnread } from '../utils/unread'
import api from '../utils/api'
import { Bell, BellRing, CalendarDays, ChevronDown, MoreHorizontal, CheckCheck, Palette, Info, MessagesSquare, ScanSearch, Stethoscope, Presentation, QrCode, Share2, Download, FileText, LogOut, RefreshCw, Maximize2, Menu, Minimize2, Moon, Search, Settings, ShieldCheck, Sun, UserRound, Workflow } from 'lucide-react'
import { desktop, isDesktop, toggleFullScreen } from '../utils/desktop'
import { useAuth } from '../context/AuthContext'
import { useTheme } from '../context/ThemeContext'
import { useToast } from '../context/ToastContext'
import { shareApp } from '../utils/shareApp'
import { automationApi, historyApi, skinApi } from '../utils/api'
import { timeAgo } from '../utils/classes'
import { clearNotifications, markAllRead, markRead, useNotifications } from '../utils/notifications'
import Avatar from './Avatar'
import { startPresentation } from './PresentationMode'
import { tzOptions, useNow, useTimeSettings } from '../utils/clock'

export { initials } from './Avatar'

const SEEN_KEY = 'skinfair_notif_seen'
const readSeen = () => { try { return Number(localStorage.getItem(SEEN_KEY)) || 0 } catch { return 0 } }

function useOutside(ref, onOut) {
  useEffect(() => {
    const h = (e) => ref.current && !ref.current.contains(e.target) && onOut()
    const k = (e) => e.key === 'Escape' && onOut()
    document.addEventListener('mousedown', h)
    document.addEventListener('keydown', k)
    return () => { document.removeEventListener('mousedown', h); document.removeEventListener('keydown', k) }
  }, [ref, onOut])
}

const KIND = {
  message: [MessagesSquare, 'bg-sky-500/12 text-sky-600 dark:text-sky-300'],
  diagnosis: [Stethoscope, 'bg-accent-soft text-accent'],
  alert: [BellRing, 'bg-red-500/12 text-red-600 dark:text-red-300'],
  review: [ShieldCheck, 'bg-violet-500/12 text-violet-600 dark:text-violet-300'],
  appointment: [CalendarDays, 'bg-amber-500/12 text-amber-600 dark:text-amber-300'],
  analysis: [ScanSearch, 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-300'],
  account: [UserRound, 'bg-pink-500/12 text-pink-600 dark:text-pink-300'],
  info: [Info, 'bg-subtle text-ink'],
}

function Notifications() {
  const { user } = useAuth()
  const nav = useNavigate()
  const staffView = ['admin', 'super_admin'].includes(user?.role)   // automation runs: administrators only
  const [open, setOpen] = useState(false)
  const [tab, setTab] = useState('live')
  const [runs, setRuns] = useState(null)
  const [seen, setSeen] = useState(readSeen)
  const { list, unread: liveUnread } = useNotifications()
  const ref = useRef(null)
  useOutside(ref, () => setOpen(false))
  useEffect(() => {
    if (!staffView) return undefined
    let alive = true
    const load = () => automationApi.runs({ limit: 8 }).then((r) => alive && setRuns(r)).catch(() => alive && setRuns([]))
    load()
    const t = setInterval(() => { if (!document.hidden) load() }, 60000)
    return () => { alive = false; clearInterval(t) }
  }, [staffView])
  const runsNew = (runs || []).filter((r) => new Date(r.started_at).getTime() > seen).length
  const unread = liveUnread + runsNew
  const pick = (t) => {
    setTab(t)
    if (t === 'runs') { const now = Date.now(); setSeen(now); try { localStorage.setItem(SEEN_KEY, String(now)) } catch { /* ignore */ } }
  }
  const go = (n) => { markRead(n.id); setOpen(false); if (n.link) nav(n.link) }
  return (
    <div className="relative" ref={ref}>
      <button onClick={() => setOpen((o) => !o)} className="icon-btn relative" aria-label={`Notifications${unread ? ` (${unread} new)` : ''}`} aria-expanded={open}>
        <Bell className="h-5 w-5" />
        {unread > 0 && <span className="absolute -right-0.5 -top-0.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-bold text-white ring-2 ring-surface">{unread > 9 ? '9+' : unread}</span>}
      </button>
      {open && (
        <div className="fixed inset-x-3 top-[calc(4.25rem+var(--sat,0px))] z-50 animate-pop rounded-3xl bg-surface p-2 shadow-pop ring-1 ring-line sm:absolute sm:inset-x-auto sm:right-0 sm:top-auto sm:mt-2 sm:w-[24rem]" role="dialog" aria-label="Notifications">
          <div className="flex items-center justify-between gap-2 px-2 pb-2 pt-1.5">
            <p className="text-base font-bold text-ink">Notifications</p>
            {tab === 'live' && liveUnread > 0 && <button type="button" onClick={markAllRead} className="inline-flex items-center gap-1 text-xs font-semibold text-accent hover:underline"><CheckCheck className="h-3.5 w-3.5" /> Mark all read</button>}
          </div>
          {staffView && (
            <div className="mx-1 mb-2 grid grid-cols-2 rounded-full bg-subtle p-1 text-xs font-semibold">
              {[['live', `Activity${liveUnread ? ` · ${liveUnread}` : ''}`], ['runs', `Automations${runsNew ? ` · ${runsNew}` : ''}`]].map(([k, l]) => (
                <button key={k} type="button" onClick={() => pick(k)} className={`rounded-full py-1.5 transition ${tab === k ? 'bg-surface text-ink shadow-sm' : 'text-muted hover:text-ink'}`}>{l}</button>
              ))}
            </div>
          )}
          {tab === 'live' ? (
            <>
              {list.length === 0 && (
                <div className="px-4 py-8 text-center">
                  <Bell className="mx-auto h-7 w-7 text-muted" />
                  <p className="mt-2 text-sm font-semibold text-ink">You're all caught up</p>
                  <p className="mt-0.5 text-xs text-muted">Messages, diagnoses, reviews and check-ups appear here the moment they happen, on this device and your phone.</p>
                </div>
              )}
              <ul className="max-h-[min(24rem,60vh)] space-y-0.5 overflow-y-auto overscroll-contain">
                {list.map((n) => {
                  const [Icon, tone] = KIND[n.kind] || KIND.info
                  return (
                    <li key={n.id}>
                      <button type="button" onClick={() => go(n)} className={`flex w-full gap-3 rounded-2xl px-2.5 py-2.5 text-left transition hover:bg-subtle ${n.read ? '' : 'bg-accent-soft/40'}`}>
                        <span className={`flex h-9 w-9 flex-none items-center justify-center rounded-2xl ${tone}`}><Icon className="h-4 w-4" /></span>
                        <span className="min-w-0 flex-1">
                          <span className={`block truncate text-sm text-ink ${n.read ? 'font-medium' : 'font-bold'}`}>{n.title}</span>
                          {n.text && <span className="line-clamp-2 block text-xs text-muted">{n.text}</span>}
                          <span className="mt-0.5 block text-[11px] text-muted">{timeAgo(new Date(n.at).toISOString())}</span>
                        </span>
                        {!n.read && <span className="mt-1.5 h-2 w-2 flex-none rounded-full bg-accent" />}
                      </button>
                    </li>
                  )
                })}
              </ul>
              <div className="mt-1 grid grid-cols-2 gap-1">
                <Link to="/messages" onClick={() => setOpen(false)} className="flex items-center justify-center gap-2 rounded-2xl bg-subtle py-2.5 text-sm font-medium text-ink hover:bg-line/60"><MessagesSquare className="h-4 w-4" /> Messages</Link>
                <button type="button" onClick={clearNotifications} disabled={!list.length} className="flex items-center justify-center gap-2 rounded-2xl bg-subtle py-2.5 text-sm font-medium text-ink hover:bg-line/60 disabled:opacity-40">Clear all</button>
              </div>
            </>
          ) : (
            <>
              {runs === null && <p className="px-3 py-4 text-sm text-muted">Loading…</p>}
              {runs?.length === 0 && <p className="px-3 py-4 text-sm text-muted">No automation runs yet. Jobs start a few minutes after the server starts.</p>}
              <ul className="max-h-[min(24rem,60vh)] overflow-y-auto">
                {runs?.map((r) => (
                  <li key={r.id} className="flex gap-3 rounded-2xl px-3 py-2.5 hover:bg-subtle">
                    <span className={`mt-1.5 h-2 w-2 flex-none rounded-full ${r.status === 'ok' ? 'bg-brand-500' : r.status === 'error' ? 'bg-red-500' : 'bg-amber-400'}`} />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium capitalize text-ink">{r.job_key.replaceAll('_', ' ')}</p>
                      <p className="line-clamp-2 text-xs text-muted">{r.summary}</p>
                      <p className="mt-0.5 text-[11px] text-muted">{timeAgo(r.started_at)}</p>
                    </div>
                  </li>
                ))}
              </ul>
              <Link to="/automations" onClick={() => setOpen(false)} className="mt-1 flex items-center justify-center gap-2 rounded-2xl bg-subtle py-2.5 text-sm font-medium text-ink hover:bg-line/60">
                <Workflow className="h-4 w-4" /> Open automations
              </Link>
            </>
          )}
        </div>
      )}
    </div>
  )
}

function FullScreenButton() {
  const t = useT()
  const [on, setOn] = useState(false)
  useEffect(() => {
    if (isDesktop) {
      desktop.getSettings().then((s) => setOn(s.fullscreen)).catch(() => {})
      return desktop.onFullScreen(setOn)
    }
    const h = () => setOn(!!document.fullscreenElement)
    document.addEventListener('fullscreenchange', h)
    return () => document.removeEventListener('fullscreenchange', h)
  }, [])
  if (!isDesktop && !document.fullscreenEnabled) return null
  return (
    <button onClick={async () => setOn(await toggleFullScreen())} className="icon-btn hidden sm:inline-flex xl:hidden min-[1800px]:inline-flex" aria-label={t(on ? 'Exit full screen (F11)' : 'Full screen (F11)')} title={t(on ? 'Exit full screen (F11)' : 'Full screen (F11)')}>
      {on ? <Minimize2 className="h-5 w-5" /> : <Maximize2 className="h-5 w-5" />}
    </button>
  )
}

function AccountMenu() {
  const t = useT()
  const { user, logout, can } = useAuth()
  const toast = useToast()
  const { uiStyle, setUiStyle, setColor } = useTheme()
  const [open, setOpen] = useState(false)
  const [upd, setUpd] = useState(null)       // desktop app: update status from the updater
  const asked = useRef(false)
  const ref = useRef(null)
  const nav = useNavigate()
  useOutside(ref, () => setOpen(false))
  useEffect(() => {
    if (!isDesktop || !desktop.onUpdate) return undefined
    return desktop.onUpdate((st) => {
      setUpd(st)
      // tell the user the outcome of a check they started from this menu
      if (asked.current && st?.message && st.status !== 'checking') {
        if (st.status === 'error' || st.status === 'unavailable') toast.error('Updates', st.message)
        else toast.info('Updates', st.message)
        if (st.status !== 'downloading') asked.current = false
      }
    })
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const checkUpdates = async () => {
    setOpen(false)
    asked.current = true
    toast.info('Updates', 'Checking for a new version…')
    const st = await desktop.checkUpdates()
    if (st?.status === 'unavailable' || st?.status === 'error') { toast.error('Updates', st.message); asked.current = false }
  }
  const [more, setMore] = useState(false)
  useEffect(() => { if (!open) setMore(false) }, [open])
  return (
    <div className="relative" ref={ref}>
      <button onClick={() => setOpen((o) => !o)} className="icon-btn" aria-label="Account menu" aria-expanded={open}>
        <UserRound className="h-5 w-5" />
      </button>
      {open && (
        <div className="absolute right-0 z-50 mt-2 w-64 animate-pop rounded-3xl bg-surface p-2 shadow-pop ring-1 ring-line" role="menu">
          <div className="flex items-center gap-3 border-b border-line px-3 pb-3 pt-2">
            <Avatar name={user?.full_name} src={user?.avatar_url} size="h-10 w-10" />
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-ink">{user?.full_name}</p>
              <p className="truncate text-xs text-muted">{user?.email}</p>
            </div>
          </div>
          {[['/profile', 'My profile', UserRound], ['/settings', 'Settings', Settings]].map(([to, l, I]) => (
            <button key={to} role="menuitem" onClick={() => { setOpen(false); nav(to) }} className="mt-1 flex w-full items-center gap-2.5 rounded-2xl px-3 py-2.5 text-sm text-ink2 hover:bg-subtle">
              <I className="h-4 w-4" /> {l}
            </button>
          ))}
          {upd?.status === 'ready' && isDesktop && (
            <button role="menuitem" onClick={() => desktop.installUpdate()} className="mt-1 flex w-full items-center gap-2.5 rounded-2xl bg-accent-soft px-3 py-2.5 text-sm font-semibold text-accent hover:opacity-90"><Download className="h-4 w-4" /> Restart to update</button>
          )}
          {can('look_switch') && <button role="menuitem" data-testid="look-switch" onClick={() => { const nu = uiStyle !== 'ember'; setUiStyle(nu ? 'ember' : 'glass'); setColor(nu ? 'ember' : 'green'); toast.success(nu ? 'New look on' : 'Old look on', 'Change it any time here or in Settings → Appearance.') }} className="mt-1 flex w-full items-center gap-2.5 rounded-2xl px-3 py-2.5 text-sm text-ink2 hover:bg-subtle"><Palette className="h-4 w-4" /> {uiStyle === 'ember' ? 'Old look' : 'New look'}<span className="ml-auto rounded-full bg-subtle px-2 py-0.5 text-[10px] font-bold uppercase text-muted">{uiStyle === 'ember' ? 'New' : 'Old'}</span></button>}
          {can('share_app') && <button role="menuitem" data-testid="share-app" onClick={async () => { setOpen(false); if (await shareApp() === 'copied') toast.success('App link copied', 'Paste it in WhatsApp, SMS or e-mail.') }} className="mt-1 flex w-full items-center gap-2.5 rounded-2xl px-3 py-2.5 text-sm text-ink2 hover:bg-subtle"><Share2 className="h-4 w-4" /> Share the app</button>}
          {/* poster, about, updates and presentation: one "More" option that opens in place */}
          <button role="menuitem" aria-expanded={more} onClick={() => setMore((m) => !m)} className="mt-1 flex w-full items-center gap-2.5 rounded-2xl px-3 py-2.5 text-sm text-ink2 hover:bg-subtle">
            <MoreHorizontal className="h-4 w-4" /> More <ChevronDown className={`ml-auto h-4 w-4 text-muted transition-transform ${more ? 'rotate-180' : ''}`} />
          </button>
          {more && (
            <div className="ml-3 mt-0.5 animate-fadein space-y-0.5 border-l-2 border-line pl-2">
              <button role="menuitem" onClick={() => { setOpen(false); nav('/poster') }} className="flex w-full items-center gap-2.5 rounded-2xl px-3 py-2 text-sm text-ink2 hover:bg-subtle"><QrCode className="h-4 w-4" /> {user?.role === 'patient' ? 'App QR code' : 'Clinic poster (QR)'}</button>
              <button role="menuitem" onClick={() => { setOpen(false); nav('/about') }} className="flex w-full items-center gap-2.5 rounded-2xl px-3 py-2 text-sm text-ink2 hover:bg-subtle"><Info className="h-4 w-4" /> About SkinFair</button>
              {isDesktop && desktop.checkUpdates && upd?.status !== 'ready' && <button role="menuitem" onClick={checkUpdates} className="flex w-full items-center gap-2.5 rounded-2xl px-3 py-2 text-sm text-ink2 hover:bg-subtle"><RefreshCw className="h-4 w-4" /> Install update…</button>}
              <button role="menuitem" onClick={() => { setOpen(false); startPresentation() }} className="flex w-full items-center gap-2.5 rounded-2xl px-3 py-2 text-sm text-ink2 hover:bg-subtle"><Presentation className="h-4 w-4" /> Presentation mode</button>
            </div>
          )}
          <button role="menuitem" onClick={async () => { setOpen(false); await logout(); nav('/login') }}
            className="flex w-full items-center gap-2.5 rounded-2xl px-3 py-2.5 text-sm text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-500/10">
            <LogOut className="h-4 w-4" /> {t('Sign out')}
          </button>
        </div>
      )}
    </div>
  )
}

/** Phone: logo, the page name and a dot that is green while live updates are connected. */
function PhoneTitle() {
  const t = useT()
  const { pathname } = useLocation()
  const [live, setLive] = useState(liveState())
  useEffect(() => onLiveState(setLive), [])
  const current = ALL_NAV.find((n) => (n.end ? pathname === n.to : n.to !== '/' && pathname.startsWith(n.to))) || ALL_NAV[0]
  // real-time date and time on the phone (same settings as the computer: 12/24 h, time zone, seconds)
  const ts = useTimeSettings()
  const now = useNow(ts.seconds ? 1 : 15)
  const o = tzOptions(ts)
  const time = now.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', ...(ts.seconds ? { second: '2-digit' } : {}), ...o })
  const date = now.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', ...o })
  return (
    <div className="flex min-w-0 flex-1 items-center gap-2.5 md:hidden">
      <LogoMark className="h-9 w-9 flex-none" />
      <div className="min-w-0">
        <p className="truncate text-[17px] font-extrabold leading-tight tracking-tight text-ink">{current.to === '/' ? 'SkinFair' : t(current.label)}</p>
        <p className="flex items-center gap-1.5 whitespace-nowrap text-[11px] font-semibold text-muted">
          <span className={`h-2 w-2 flex-none rounded-full ${live === 'live' ? 'animate-pulse bg-emerald-500' : 'bg-amber-400'}`} title={live === 'live' ? t('Live') : t('Connecting…')} />
          <span className="tabular-nums text-ink2">{time}</span><WeatherChip /><span className="truncate">{date}</span>
        </p>
      </div>
    </div>
  )
}

/** Administrators: one compact row of always-visible shortcuts (with live counts), in a fixed order. */
function AdminShortcuts() {
  const { user } = useAuth()
  const sup = user?.role === 'super_admin'
  const unread = useUnread()
  const dots = useDots()
  const [requests, setRequests] = useState(0)
  const count = () => { if (sup) api.get('/admin/role-requests').then((r) => setRequests(r.data.length)).catch(() => {}) }
  useEffect(() => { count(); const t = setInterval(() => { if (!document.hidden) count() }, 60000); return () => clearInterval(t) }, [sup]) // eslint-disable-line react-hooks/exhaustive-deps
  useLiveEvent(['role.request', 'role.decision', 'live.reconnected'], () => setTimeout(count, 500))
  const items = [
    ['/messages', MessagesSquare, 'Messages', unread.total],
    ['/users', Users, 'Users', 0],
    ...(sup ? [['/admin/requests', UserCheck, 'Account requests', requests]] : []),
    ['/admin', ShieldHalf, 'Admin panel', 0],
    ['/settings', Settings, 'Settings', 0],
  ]
  return (
    <nav aria-label="Admin shortcuts" className="hidden flex-none items-center gap-0.5 rounded-full bg-surface p-1 shadow-card ring-1 ring-black/[.03] dark:ring-line lg:flex">
      {items.map(([to, Icon, label, n]) => (
        <Link key={to} to={to} title={label} aria-label={n ? `${label} (${n})` : label}
          className="relative flex h-10 w-10 items-center justify-center rounded-full text-ink2 transition hover:bg-subtle hover:text-ink">
          <Icon className="h-[19px] w-[19px]" />
          {n > 0 ? <span className="absolute -right-0.5 -top-0.5 flex h-[17px] min-w-[17px] items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-bold text-white ring-2 ring-surface">{n > 9 ? '9+' : n}</span>
            : dots.includes(to) && <span aria-label="New" className={`absolute right-1 top-1 ${dotClass}`} />}
        </Link>
      ))}
    </nav>
  )
}

/** Live date and time (Settings -> Appearance -> Date & time: 12/24 h, time zone, seconds). */
function LiveClock() {
  const s = useTimeSettings()
  const now = useNow(s.seconds ? 1 : 60)
  const o = tzOptions(s)
  const date = now.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', ...o })
  const dateShort = now.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', ...o })
  const time = now.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', ...(s.seconds ? { second: '2-digit' } : {}), ...o })
  return (
    <Link to="/settings?tab=appearance" className="pill-btn hidden h-12 flex-none gap-2 whitespace-nowrap px-5 text-ink2 xl:inline-flex" title="Date & time settings"
      aria-label={`${date}, ${time}${s.tz !== 'auto' ? ` (${s.tz})` : ''}`}>
      <CalendarDays className="h-5 w-5" /> <span className="hidden min-[1800px]:inline">{date}</span><span className="min-[1800px]:hidden">{dateShort}</span>
      <span className="font-bold tabular-nums text-ink">{time}</span>
      {s.tz !== 'auto' && <span className="text-[11px] text-muted">{s.tz.split('/').pop().replace(/_/g, ' ')}</span>}
    </Link>
  )
}

export default function Topbar({ onMenu, onSearch }) {
  const { user } = useAuth()
  const t = useT()
  const { resolved, toggle } = useTheme()
  const toast = useToast()
  const nav = useNavigate()
  const [busy, setBusy] = useState(false)

  const report = async () => {
    setBusy(true)
    try {
      // the newest analysis of either kind: a lesion report, or an everyday skin-photo report
      const [page, skin] = await Promise.all([historyApi.list({ page: 1, page_size: 1 }), skinApi.recent(1).catch(() => [])])
      const les = page.items?.[0]
      const sk = skin?.[0]
      if (sk && (!les || Date.parse(sk.created_at) > Date.parse(les.created_at))) nav(`/skin-analysis/${sk.id}`)
      else if (les) nav(`/report/${les.id}`)
      else { toast.info('No analyses yet', 'Run an analysis first, then generate its report.'); nav('/predict') }
    } catch {
      toast.error('Could not load your latest analysis')
    } finally { setBusy(false) }
  }

  return (
    <header className="no-print relative z-20 flex items-center gap-1.5 py-3 sm:gap-3 lg:py-4">
      <PhoneTitle />
      <button onClick={onSearch} className="icon-btn md:hidden" aria-label="Search pages, conditions and actions"><Search className="h-5 w-5" /></button>
      <button onClick={onSearch} className="pill-btn hidden h-12 flex-1 justify-start gap-3 px-5 text-muted md:inline-flex md:max-w-xl" aria-label="Search pages, conditions and actions">
        <Search className="h-5 w-5 flex-none text-ink2" /> <span className="flex-1 truncate text-left">{t('Search')}</span>
        <span className="kbd hidden sm:inline">⌘K</span>
      </button>
      <div className="hidden flex-1 md:block" />
      {['admin', 'super_admin'].includes(user?.role) && <AdminShortcuts />}
      <Notifications />
      <button onClick={toggle} className="icon-btn hidden sm:inline-flex" aria-label={`Switch to ${resolved === 'dark' ? 'light' : 'dark'} theme`}>
        {resolved === 'dark' ? <Sun className="h-5 w-5" /> : <Moon className="h-5 w-5" />}
      </button>
      <FullScreenButton />
      <AccountMenu />
      <LiveClock />
      <button onClick={report} disabled={busy} aria-label={t('Generate Report')} title={t('Generate Report')}
        className="report-btn inline-flex h-12 w-12 flex-none items-center justify-center gap-2 rounded-full bg-brand-600 text-sm font-medium text-white shadow-glow transition hover:bg-brand-700 disabled:opacity-60 whitespace-nowrap min-[1800px]:w-auto min-[1800px]:px-5">
        <FileText className="h-5 w-5" /> <span className="hidden min-[1800px]:inline">{t('Generate Report')}</span>
      </button>
    </header>
  )
}
