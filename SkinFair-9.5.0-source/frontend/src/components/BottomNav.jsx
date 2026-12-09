import { NavLink } from 'react-router-dom'
import { Camera, LayoutDashboard, Menu, MessagesSquare, ScanSearch } from 'lucide-react'
import { useUnread } from '../utils/unread'
import { dotClass, useDots } from '../utils/dots'
import { useAuth } from '../context/AuthContext'
import { useT } from '../i18n'

/** Phone tab bar: a floating iOS-style glass bar over the page (the page scrolls underneath and shows through),
 *  the four main places one tap away and "More" for the full menu. */
export default function BottomNav({ onMore }) {
  const t = useT()
  const { can } = useAuth()
  const { total: unread } = useUnread()
  const dots = useDots()
  const Dot = ({ on }) => (on ? <span aria-label="New" className={`absolute -right-1 -top-0.5 ${dotClass}`} /> : null)
  const elsewhere = dots.some((d) => !['/', '/predict', '/messages'].includes(d))
  const Badge = () => (unread > 0 ? <span className="absolute -right-2 -top-1.5 min-w-[18px] rounded-full bg-red-500 px-1 text-center text-[10px] font-bold leading-[18px] text-white ring-2 ring-white/80 dark:ring-black/40">{unread > 9 ? '9+' : unread}</span> : null)
  const tab = ({ isActive }) => `ios-tab relative flex flex-1 flex-col items-center justify-center gap-0.5 py-2 text-[10.5px] font-semibold tracking-tight ${isActive ? 'text-accent' : 'text-ink2/75 dark:text-white/65'}`
  const Pill = () => <span className="ios-pill absolute inset-x-1.5 inset-y-1 -z-10 rounded-[20px] bg-white/80 shadow-[0_1px_4px_rgba(15,23,42,.12)] dark:bg-white/[.12] dark:shadow-none" aria-hidden="true" />
  const vibrate = () => { try { navigator.vibrate?.(8) } catch { /* not supported */ } }
  return (
    <div className="bottom-nav no-print pointer-events-none absolute inset-x-0 bottom-0 z-30 px-3 lg:hidden">
      <nav aria-label="Main" className="ios-glass pointer-events-auto relative isolate mx-auto flex max-w-md items-center rounded-[30px] px-1.5 py-1">
        <NavLink to="/" end className={tab} onClick={vibrate}><Pill /><span className="relative"><LayoutDashboard className="h-[22px] w-[22px]" /><Dot on={dots.includes('/')} /></span>{t('Home')}</NavLink>
        <NavLink to="/predict" className={tab} onClick={vibrate}><Pill /><span className="relative"><ScanSearch className="h-[22px] w-[22px]" /><Dot on={dots.includes('/predict')} /></span>{t('Analyse')}</NavLink>
        {can('live_camera') && (
          <NavLink to="/predict?mode=live" aria-label={t('Live Camera')} onClick={vibrate} className={({ isActive }) => `ember-cam -mt-8 flex flex-1 flex-col items-center gap-1 text-[10.5px] font-semibold ${isActive ? 'text-accent' : 'text-ink2/75 dark:text-white/65'}`}>
            <span className="flex h-[60px] w-[60px] items-center justify-center rounded-full bg-gradient-to-br from-brand-400 to-brand-700 text-white shadow-[0_10px_24px_-6px_rgb(var(--brand-600)/.7)] ring-[5px] ring-white/70 transition active:scale-95 dark:ring-white/10"><Camera className="h-7 w-7" /></span>
            {t('Camera')}
          </NavLink>
        )}
        {can('messages') && <NavLink to="/messages" className={tab} onClick={vibrate}><Pill /><span className="relative"><MessagesSquare className="h-[22px] w-[22px]" />{unread > 0 ? <Badge /> : <Dot on={dots.includes('/messages')} />}</span>{t('Messages')}</NavLink>}
        <button type="button" onClick={() => { vibrate(); onMore() }} className="ios-tab relative flex flex-1 flex-col items-center justify-center gap-0.5 py-2 text-[10.5px] font-semibold tracking-tight text-ink2/75 dark:text-white/65"><span className="relative"><Menu className="h-[22px] w-[22px]" /><Dot on={elsewhere} /></span>{t('More')}</button>
      </nav>
    </div>
  )
}
