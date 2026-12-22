import { useCallback, useEffect, useRef, useState } from 'react'
import { Cog, HardHat, RefreshCw, Rocket, ShieldCheck, Sparkles, Wrench } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import api from '../utils/api'
import { isNative } from '../utils/native'
import { useLiveEvent } from '../utils/live'

const STYLES = { construction: [HardHat, 'Under construction'], upgrade: [Wrench, 'Upgrading'], rocket: [Rocket, 'Launching something new'] }

const CSS = `
@keyframes sfm-spin{to{transform:rotate(360deg)}}
@keyframes sfm-spin-r{to{transform:rotate(-360deg)}}
@keyframes sfm-float{0%,100%{transform:translateY(0)}50%{transform:translateY(-10px)}}
@keyframes sfm-stripes{to{background-position:56px 0}}
@keyframes sfm-dot{0%,80%,100%{opacity:.25;transform:scale(.8)}40%{opacity:1;transform:scale(1)}}
@keyframes sfm-in{from{opacity:0;transform:translateY(18px) scale(.98)}to{opacity:1;transform:none}}
@keyframes sfm-pulse{0%{box-shadow:0 0 0 0 rgb(var(--ember)/.55)}100%{box-shadow:0 0 0 26px rgb(var(--ember)/0)}}
@keyframes sfm-pop{0%{transform:scale(.4);opacity:0}60%{transform:scale(1.08);opacity:1}100%{transform:scale(1)}}
.sfm-in{animation:sfm-in .6s cubic-bezier(.2,.8,.2,1) both}
@media (prefers-reduced-motion:reduce){.sfm-anim,.sfm-in{animation:none!important}}
`

function left(until) {
  if (!until) return null
  const ms = new Date(until).getTime() - Date.now()
  if (!(ms > 0)) return 'any moment now'
  const h = Math.floor(ms / 3600000), m = Math.floor((ms % 3600000) / 60000), s = Math.floor((ms % 60000) / 1000)
  return h ? `${h} h ${m} min` : m ? `${m} min ${String(s).padStart(2, '0')} s` : `${s} s`
}

/** The animated "under construction" screen (also the admin's preview). */
export function MaintenanceScreen({ m, onRetry, onAdmin, preview = false }) {
  const [, tick] = useState(0)
  useEffect(() => { const t = setInterval(() => tick((x) => x + 1), 1000); return () => clearInterval(t) }, [])
  const [Icon, label] = STYLES[m.style] || STYLES.construction
  const eta = left(m.until)
  return (
    <div className={`${preview ? 'relative h-full min-h-[560px] rounded-[28px]' : 'fixed inset-0 z-[200]'} flex flex-col items-center justify-center overflow-hidden bg-[#0b0b0c] px-6 text-white`}
      role="alertdialog" aria-modal={!preview} aria-label={m.title} data-testid="maintenance-screen"
      style={preview ? undefined : { paddingTop: 'calc(1.5rem + var(--sat,0px))', paddingBottom: 'calc(1.5rem + var(--sab,0px))' }}>
      <style>{CSS}</style>
      <div className="pointer-events-none absolute -left-24 -top-24 h-72 w-72 rounded-full bg-ember/25 blur-3xl" />
      <div className="pointer-events-none absolute -bottom-28 -right-20 h-80 w-80 rounded-full bg-ember/15 blur-3xl" />
      <div className="pointer-events-none absolute inset-0 opacity-[.07]" style={{ backgroundImage: 'radial-gradient(#fff 1px, transparent 1px)', backgroundSize: '18px 18px' }} />

      <div className="sfm-in relative flex w-full max-w-sm flex-col items-center text-center">
        <div className="relative mb-8 h-40 w-40">
          <Cog className="sfm-anim absolute left-0 top-2 h-24 w-24 text-white/15" style={{ animation: 'sfm-spin 9s linear infinite' }} />
          <Cog className="sfm-anim absolute bottom-0 right-0 h-16 w-16 text-ember/50" style={{ animation: 'sfm-spin-r 6s linear infinite' }} />
          <div className="sfm-anim absolute inset-0 m-auto flex h-24 w-24 items-center justify-center rounded-[28px] bg-ember shadow-[0_20px_50px_-12px_rgb(var(--ember)/.7)]"
            style={{ animation: 'sfm-float 3.2s ease-in-out infinite, sfm-pulse 2.4s ease-out infinite' }}>
            <Icon className="h-11 w-11" />
          </div>
        </div>
        <p className="text-[12px] font-bold uppercase tracking-[.18em] text-ember2">{label}</p>
        <h1 className="mt-2 text-[28px] font-extrabold leading-tight tracking-tight">{m.title || 'We are improving SkinFair'}</h1>
        <p className="mt-3 text-[15px] leading-relaxed text-white/70">{m.message}</p>

        <div className="mt-6 h-2.5 w-full overflow-hidden rounded-full bg-white/10">
          <div className="sfm-anim h-full w-full" style={{ backgroundImage: 'repeating-linear-gradient(45deg,rgb(var(--ember)) 0 14px,rgb(var(--ember-2)) 14px 28px)', backgroundSize: '56px 100%', animation: 'sfm-stripes 1.1s linear infinite' }} />
        </div>
        <div className="mt-3 flex items-center gap-1.5" aria-hidden="true">
          {[0, 1, 2].map((i) => <span key={i} className="sfm-anim h-2 w-2 rounded-full bg-white" style={{ animation: `sfm-dot 1.4s ${i * 0.18}s infinite ease-in-out` }} />)}
        </div>

        {eta && <div className="mt-5 rounded-2xl bg-white/5 px-5 py-3 ring-1 ring-white/10"><p className="text-[11px] text-white/50">Back in about</p><p className="text-xl font-extrabold tabular-nums">{eta}</p></div>}
        <p className="mt-5 inline-flex items-center gap-1.5 text-[12px] text-white/50"><ShieldCheck className="h-4 w-4 text-emerald-400" /> Your analyses and messages are safe.</p>

        <button type="button" onClick={onRetry} className="mt-6 inline-flex items-center gap-2 rounded-full bg-white px-6 py-3 text-sm font-bold text-[#111] transition active:scale-95">
          <RefreshCw className="h-4 w-4" /> Check again
        </button>
        {onAdmin && <button type="button" onClick={onAdmin} className="mt-3 text-[12px] font-semibold text-white/40 underline-offset-2 hover:underline">Admin sign-in</button>}
      </div>
    </div>
  )
}

/** "We are back": a short animated intro when maintenance ends while the app is open. */
function BackIntro({ onDone }) {
  useEffect(() => { const t = setTimeout(onDone, 2600); return () => clearTimeout(t) }, [onDone])
  return (
    <div className="fixed inset-0 z-[200] flex flex-col items-center justify-center bg-[#0b0b0c] text-white" onClick={onDone} data-testid="maintenance-back">
      <style>{CSS}</style>
      <div className="sfm-anim flex h-24 w-24 items-center justify-center rounded-[28px] bg-ember" style={{ animation: 'sfm-pop .7s cubic-bezier(.2,.8,.2,1) both, sfm-pulse 1.6s .7s ease-out 2' }}>
        <Sparkles className="h-11 w-11" />
      </div>
      <h1 className="sfm-in mt-6 text-[30px] font-extrabold tracking-tight" style={{ animationDelay: '.25s' }}>We are back!</h1>
      <p className="sfm-in mt-2 text-white/60" style={{ animationDelay: '.4s' }}>SkinFair is ready again.</p>
    </div>
  )
}

export const appliesTo = (m, user) => {
  if (!m?.on) return false
  if (m.scope === 'phones' && !isNative) return false
  if (['admin', 'super_admin'].includes(user?.role)) return false
  if (m.allow_doctors && user?.role === 'clinician') return false
  return true
}

/** Wraps the app: shows the screen while an admin has closed the app. Checks at start, every minute, when the app
 *  comes back to the front, and instantly on the live "maintenance" event. */
export default function MaintenanceGate() {
  const { user } = useAuth()
  const [m, setM] = useState(null)
  const [adminPass, setAdminPass] = useState(false)
  const [back, setBack] = useState(false)
  const shown = useRef(false)
  const check = useCallback(() => api.get('/maintenance', { timeout: 8000 }).then((r) => setM(r.data)).catch(() => {}), [])
  useEffect(() => {
    check()
    const t = setInterval(check, 60000)
    const vis = () => { if (document.visibilityState === 'visible') check() }
    document.addEventListener('visibilitychange', vis)
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', vis) }
  }, [check])
  useLiveEvent(['maintenance'], (ev) => setM(ev))
  const on = appliesTo(m, user) && !(adminPass && !user)
  useEffect(() => {
    if (on) shown.current = true
    else if (shown.current && m && !m.on) { shown.current = false; setBack(true) }
  }, [on, m])
  if (back) return <BackIntro onDone={() => setBack(false)} />
  if (!on) return null
  return <MaintenanceScreen m={m} onRetry={check} onAdmin={!user ? () => setAdminPass(true) : undefined} />
}
