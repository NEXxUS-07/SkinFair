import { lazy, Suspense, useState } from 'react'
import { Activity, ArrowUpRight, Lock, Moon, ScanSearch, ShieldCheck, Sparkles, Sun } from 'lucide-react'
import Logo, { Company, LogoMark } from './Logo'
import { useTheme } from '../context/ThemeContext'
import { STAGE_BG } from '../three/stage'
import BrandHeroArt from './BrandHero'
import DotField from './DotField'
import Onboarding, { onboarded } from './Onboarding'
import KineticIntro, { shouldPlayIntro } from './KineticIntro'
import { isNative } from '../utils/native'
import { APP_VERSION } from '../utils/version'

const AnatomyHero = lazy(() => import('./AnatomyHero'))

/** Sign-in screens: follows the phone's (or computer's) light / dark setting by itself ("Auto"); a tap picks the
 *  other look, the next tap goes back to Auto. */
function AutoThemeSwitch() {
  const { mode, resolved, setMode } = useTheme()
  const dark = resolved === 'dark'
  const next = () => setMode(mode === 'system' ? (dark ? 'light' : 'dark') : 'system')
  const label = mode === 'system' ? 'Auto' : dark ? 'Dark' : 'Light'
  return (
    <button type="button" onClick={next} data-testid="auth-theme" aria-label={`Switch to ${dark ? 'light' : 'dark'} mode (now ${label})`} title={mode === 'system' ? 'Following this device' : 'Tap to follow this device again'}
      className="flex h-10 items-center gap-1.5 rounded-full bg-white px-3 text-[12px] font-bold text-ink shadow-sm dark:bg-white/10">
      {dark ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />} {label}
    </button>
  )
}

export function ThemeSwitch({ className = '' }) {
  const { resolved, toggle } = useTheme()
  const dark = resolved === 'dark'
  return (
    <button type="button" onClick={toggle} aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'} title={dark ? 'Light mode' : 'Dark mode'}
      className={`inline-flex h-11 items-center gap-2 rounded-full bg-surface/90 px-4 text-sm font-semibold text-ink shadow-card ring-1 ring-line backdrop-blur transition hover:bg-subtle ${className}`}>
      {dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />} {dark ? 'Light' : 'Dark'}
    </button>
  )
}

const POINTS = [
  [ScanSearch, 'Lesion analysis in seconds', 'Seven lesion types, heat maps and a 24-condition skin check'],
  [ShieldCheck, 'Fair across skin tones', 'Accuracy checked on skin types I to VI'],
  [Activity, 'Track every lesion over time', 'History, body map and printable reports'],
]
const CHIPS = [
  [Sparkles, '4 AI models', 'incl. PanDerm', 'left-[6%] top-[30%]', '0s'],
  [ShieldCheck, 'Skin types I–VI', 'checked for fairness', 'right-[5%] top-[44%]', '1.2s'],
  [Lock, 'Private', 'photos stay on your server', 'left-[9%] bottom-[22%]', '2.4s'],
]

/** Sign-in layout: the 3D figure in its medical scanner on the left (behind the card on phones), floating glass
 *  facts around it, and the form on a frosted glass card on the right. */
export default function AuthShell({ children }) {
  const style = useTheme()?.uiStyle
  if (style === 'ember') return <EmberAuthShell>{children}</EmberAuthShell>
  return (
    <div className="auth-shell relative min-h-[100dvh] bg-frame lg:grid lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
      <aside className="fixed inset-0 overflow-hidden lg:sticky lg:top-0 lg:h-[100dvh]" style={{ background: STAGE_BG }}>
        {/* soft colour glows behind the stage */}
        <div aria-hidden="true" className="pointer-events-none absolute inset-0">
          <div className="absolute -left-[10%] top-[10%] h-[55%] w-[60%] rounded-full bg-teal-400/25 blur-[90px]" />
          <div className="absolute -right-[10%] bottom-[5%] h-[50%] w-[55%] rounded-full bg-violet-500/25 blur-[90px]" />
        </div>
        <div className="absolute inset-0 lg:left-auto lg:w-[60%]">
          <Suspense fallback={null}><AnatomyHero className="absolute inset-0 opacity-60 lg:opacity-100" /></Suspense>
          {CHIPS.map(([Icon, t, d, pos, delay]) => (
            <div key={t} className={`auth-chip pointer-events-none absolute hidden items-center gap-2.5 rounded-2xl bg-white/10 px-3.5 py-2.5 text-white shadow-[0_10px_30px_-10px_rgba(0,0,0,.5)] ring-1 ring-white/20 lg:flex ${pos}`} style={{ animationDelay: delay }}>
              <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-teal-300 to-sky-500 text-slate-950"><Icon className="h-4 w-4" /></span>
              <span><span className="block text-sm font-bold leading-tight">{t}</span><span className="block text-[11px] text-white/70">{d}</span></span>
            </div>
          ))}
        </div>
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#030812]/90 via-transparent to-[#030812]/40" />
        <div className="relative hidden h-full flex-col justify-between p-10 text-white lg:flex xl:p-14">
          <div className="flex items-center gap-3"><LogoMark className="h-10 w-10" light /><span><span className="block text-2xl font-extrabold leading-tight tracking-tight">SkinFair</span><Company light /></span></div>
          <div className="max-w-[min(28rem,44%)]">
            <span className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1 text-xs font-bold uppercase tracking-wider text-teal-200 ring-1 ring-white/15"><span className="h-1.5 w-1.5 rounded-full bg-teal-300 shadow-[0_0_8px_2px_rgba(94,234,212,.7)]" />Skin health</span>
            <h1 className="mt-4 text-[40px] font-extrabold leading-[1.05] tracking-tight xl:text-[48px]">See your skin<br /><span className="bg-gradient-to-r from-teal-200 via-sky-300 to-violet-300 bg-clip-text text-transparent">the way a specialist does.</span></h1>
            <ul className="mt-8 space-y-4">
              {POINTS.map(([Icon, t, d]) => (
                <li key={t} className="flex items-start gap-4">
                  <span className="flex h-11 w-11 flex-none items-center justify-center rounded-2xl bg-white/10 ring-1 ring-white/15"><Icon className="h-5 w-5 text-teal-200" /></span>
                  <span><span className="block text-[17px] font-bold">{t}</span><span className="block text-sm text-white/65">{d}</span></span>
                </li>
              ))}
            </ul>
          </div>
          <p className="text-xs text-white/50">© SkinFair · AI decision support. Results do not replace a doctor&apos;s diagnosis.</p>
        </div>
      </aside>
      <div className="relative z-10 flex min-h-[100dvh] flex-col px-4 py-6 sm:px-8">
        <div className="flex items-center justify-between">
          <span className="lg:invisible"><span className="inline-flex rounded-full bg-surface/90 px-3 py-1.5 shadow-card ring-1 ring-line"><Logo /></span></span>
          <ThemeSwitch />
        </div>
        <main className="flex flex-1 items-center justify-center py-8">
          <div className="auth-card relative w-full max-w-[460px] animate-fadein rounded-[32px] p-[1px]">
            <div className="rounded-[31px] bg-surface/95 p-7 shadow-pop sm:p-10 lg:bg-surface">
              {children}
              <p className="mt-6 flex items-center justify-center gap-1.5 border-t border-line pt-4 text-[11px] font-medium text-muted"><Lock className="h-3 w-3" />2-step verification · passkeys · encrypted sessions</p>
            </div>
          </div>
        </main>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-white/70 lg:text-muted">© SkinFair · Results do not replace a doctor&apos;s diagnosis.</p>
        </div>
      </div>
    </div>
  )
}

/** The Ember sign-in layout (the phone app look): light grey page, a black card with the dot-matrix logo, the form on
 *  a white rounded card. On the phone the swipe-to-start welcome comes first, once. */
function EmberAuthShell({ children }) {
  const [intro, setIntro] = useState(() => (isNative && !onboarded()) || /[?&]welcome\b/.test(window.location.search))
  const [kinetic, setKinetic] = useState(shouldPlayIntro)   // 9.13 opening animation, once per app start
  return (
    <div className="auth-ember flex min-h-[100dvh] flex-col bg-[rgb(var(--canvas))] px-4 pb-[calc(1rem+var(--sab,0px))] pt-[calc(.75rem+var(--sat,0px))] text-ink lg:h-[100dvh] lg:overflow-hidden lg:px-8 lg:py-6" data-testid="ember-auth">
      <DotField tint="79,123,255" />
      {kinetic && <KineticIntro onDone={() => setKinetic(false)} />}
      {intro && <Onboarding onDone={() => setIntro(false)} />}
      <div className="relative z-[1] mx-auto flex w-full max-w-[460px] flex-1 flex-col lg:min-h-0 lg:max-w-[1180px]">
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-2.5"><LogoMark className="h-9 w-9 lg:h-10 lg:w-10" /><span className="text-[22px] font-extrabold tracking-tight lg:text-[26px]">SkinFair<sup className="text-[13px]">°</sup></span></span>
          <span className="flex items-center gap-2">
            <span className="text-[12px] text-muted">Version {APP_VERSION.split('.').slice(0, 2).join('.')}</span>
            <AutoThemeSwitch />
          </span>
        </div>
        <div className="mt-3 flex-1 lg:mt-5 lg:grid lg:min-h-0 lg:grid-cols-[1.1fr_1fr] lg:items-stretch lg:gap-6">
          <div className="brand-hero relative overflow-hidden rounded-[28px] p-4 lg:flex lg:min-h-0 lg:flex-col lg:justify-between lg:rounded-[36px] lg:p-10" style={{ '--line': '58 58 62' }} data-testid="auth-hero">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider lg:text-[11px]"><span className="h-1.5 w-1.5 rounded-full bg-[#7FA6FF] shadow-[0_0_8px_2px_rgba(127,166,255,.7)]" />AI skin check</span>
              <span className="flex h-9 w-9 items-center justify-center rounded-full bg-white text-[#0B1122] lg:h-12 lg:w-12"><ArrowUpRight className="h-4 w-4 lg:h-5 lg:w-5" /></span>
            </div>
            <div className="flex items-end justify-between gap-3 lg:block">
              <div className="order-2 my-2 w-[30%] flex-none lg:my-[min(5vh,40px)] lg:w-full"><BrandHeroArt className="w-full lg:w-[min(46%,36vh)]" /></div>
            <div className="order-1 min-w-0">
              <p className="mt-3 text-[24px] font-extrabold leading-[1.02] tracking-[-0.03em] lg:text-[clamp(36px,5.6vh,54px)]">Check smarter.<span className="block text-[#9DB6FF]/60">Care anywhere.</span></p>
              <ul className="mt-[min(4vh,32px)] hidden gap-3 lg:grid lg:grid-cols-3">
                {[['7', 'skin conditions'], ['I–VI', 'skin types checked'], ['24/7', 'doctor messages']].map(([n, l]) => (
                  <li key={l} className="rounded-2xl bg-white/[.07] p-3 ring-1 ring-white/10"><b className="block text-[22px] font-extrabold">{n}</b><span className="text-[12px] text-white/55">{l}</span></li>
                ))}
              </ul>
            </div>
            </div>
          </div>
          <main className="mt-3 animate-fadein rounded-[28px] bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,.04),0_14px_34px_-24px_rgba(0,0,0,.35)] dark:bg-[rgb(var(--surface))] sm:p-8 lg:mt-0 lg:flex lg:min-h-0 lg:flex-col lg:overflow-y-auto lg:rounded-[36px] lg:px-12 lg:py-6">
            <div className="mx-auto w-full max-w-[420px] lg:my-auto">
              {children}
              <p className="mt-6 flex items-center justify-center gap-1.5 border-t border-line pt-4 text-[11px] font-medium text-muted"><Lock className="h-3 w-3" />2-step verification · passkeys · encrypted sessions</p>
            </div>
          </main>
        </div>
        <p className="mt-3 text-center text-xs text-muted">© SkinFair · Results do not replace a doctor&apos;s diagnosis.</p>
      </div>
    </div>
  )
}

export function AuthIcon({ icon: Icon, tone = 'brand' }) {
  const t = { brand: 'bg-accent-soft text-accent', red: 'bg-red-50 text-red-600 dark:bg-red-500/10 dark:text-red-400', amber: 'bg-amber-50 text-amber-600 dark:bg-amber-500/10' }
  return <div className={`mb-6 flex h-14 w-14 items-center justify-center rounded-full ${t[tone]}`}>{Icon ? <Icon className="h-6 w-6" /> : <LogoMark className="h-7 w-7" />}</div>
}

export const Field = ({ label, error, children, hint, id }) => (
  <div>
    <label htmlFor={id} className="mb-2 block text-[15px] font-semibold text-ink">{label}</label>
    {children}
    {hint && !error && <p id={`${id}-hint`} className="mt-1 text-xs text-muted">{hint}</p>}
    {error && <p id={`${id}-error`} className="mt-1 text-xs text-red-600 dark:text-red-400" role="alert">{error}</p>}
  </div>
)

export const Alert = ({ tone = 'red', children }) => {
  const t = {
    red: 'bg-red-50 text-red-700 ring-red-100 dark:bg-red-500/10 dark:text-red-300 dark:ring-red-500/20',
    green: 'bg-brand-50 text-brand-800 ring-brand-100 dark:bg-brand-500/10 dark:text-brand-200 dark:ring-brand-500/20',
    amber: 'bg-amber-50 text-amber-800 ring-amber-100 dark:bg-amber-500/10 dark:text-amber-200 dark:ring-amber-500/20',
  }
  return <div role={tone === 'red' ? 'alert' : 'status'} className={`rounded-2xl px-4 py-3 text-sm ring-1 ${t[tone]}`}>{children}</div>
}

export const inputCls = 'input h-14 rounded-2xl px-5 text-lg'
export const submitCls = 'flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-brand-600 px-4 text-base font-bold text-white shadow-glow transition hover:bg-brand-700 disabled:opacity-60'

/** 0-4 score + label for the password meter (length, character classes, no obvious patterns). */
export function passwordScore(pw) {
  if (!pw) return { score: 0, label: '', ok: false }
  let s = 0
  if (pw.length >= 8) s++
  if (pw.length >= 12) s++
  if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) s++
  if (/\d/.test(pw) && /[^A-Za-z0-9]/.test(pw)) s++
  if (/^(password|qwerty|12345|admin)/i.test(pw)) s = Math.min(s, 1)
  const ok = pw.length >= 8 && /\d/.test(pw) && /[a-z]/i.test(pw) && pw.trim() === pw
  return { score: s, ok, label: ['Too weak', 'Weak', 'Fair', 'Good', 'Strong'][s] }
}

export function PasswordMeter({ value }) {
  const { score, label } = passwordScore(value)
  if (!value) return null
  const colors = ['bg-red-500', 'bg-red-500', 'bg-amber-500', 'bg-brand-500', 'bg-brand-600']
  return (
    <div className="mt-2" aria-live="polite">
      <div className="flex gap-1" aria-hidden="true">{[0, 1, 2, 3].map((i) => <span key={i} className={`h-1.5 flex-1 rounded-full ${i < score ? colors[score] : 'bg-subtle'}`} />)}</div>
      <p className="mt-1 text-xs text-muted">Strength: {label}. Use 8+ characters with letters and numbers.</p>
    </div>
  )
}

/** "Continue with Google" with the real four-colour Google logo. A link (browser / desktop) or a button (phone app). */
export function GoogleButton({ href, onClick, busy }) {
  const cls = 'flex h-14 w-full items-center justify-center gap-3 rounded-2xl bg-surface text-base font-semibold text-ink ring-1 ring-line transition hover:bg-subtle active:scale-[.99] disabled:opacity-60'
  const inner = (
    <>
      {busy ? <span className="h-5 w-5 animate-spin rounded-full border-2 border-line border-t-accent" /> : (
        <svg viewBox="0 0 48 48" className="h-5 w-5" aria-hidden="true">
          <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
          <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
          <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
          <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
        </svg>
      )}
      Continue with Google
    </>
  )
  return onClick
    ? <button type="button" onClick={onClick} disabled={busy} className={cls}>{inner}</button>
    : <a href={href} className={cls}>{inner}</a>
}

export function Divider({ children = 'or' }) {
  return <div className="my-6 flex items-center gap-3 text-xs uppercase tracking-wider text-muted"><span className="h-px flex-1 bg-line" />{children}<span className="h-px flex-1 bg-line" /></div>
}
