import { useCallback, useEffect, useState } from 'react'
import { CloudOff, Loader2, MapPin, RefreshCw, Sun } from 'lucide-react'
import { weatherApi } from '../utils/api'
import { lastKnown, remember } from '../utils/location'
import { locationTap } from '../utils/nativeGeo'
import { localDay, widgetSync } from '../utils/widget'

const KEY = "sf_uv_today"
const TONE = {
  emerald: ['from-emerald-500 to-teal-600', 'bg-emerald-400'], amber: ['from-amber-400 to-orange-500', 'bg-amber-300'],
  orange: ['from-orange-500 to-red-500', 'bg-orange-300'], red: ['from-red-500 to-rose-700', 'bg-red-300'],
  violet: ['from-violet-500 to-fuchsia-700', 'bg-violet-300'], slate: ['from-slate-500 to-slate-700', 'bg-slate-300'],
}
const saved = () => { try { return JSON.parse(localStorage.getItem(KEY) || 'null') } catch { return null } }
const ago = (t) => { const m = Math.round((Date.now() - t) / 60000); return m < 60 ? `${Math.max(1, m)} min ago` : `${Math.round(m / 60)} h ago` }
const where = () => new Promise((resolve, reject) => {
  if (!navigator.geolocation) { reject(Object.assign(new Error('none'), { code: 2 })); return }
  navigator.geolocation.getCurrentPosition((p) => resolve({ lat: p.coords.latitude, lon: p.coords.longitude }), reject, { enableHighAccuracy: false, timeout: 12000, maximumAge: 30 * 60000 })
})

/** 10.2 home card: today's UV, temperature and humidity where you are, with 2-4 skin tips. Works from the last
 *  answer when offline; asks for location only when tapped (or when it is already allowed). */
export default function UVCard({ className = '' }) {
  const [wx, setWx] = useState(saved)
  const [state, setState] = useState('idle')   // idle | loading | denied | offline | error | ok
  const load = useCallback(async (ask = true) => {
    if (!navigator.onLine) { setState(saved() ? 'offline' : 'offline'); return }
    setState('loading')
    try {
      let loc = lastKnown(3 * 3600 * 1000)
      if (!loc) { if (!ask) { setState('idle'); return } loc = await where(); remember({ ...loc, source: 'gps' }) }
      const w = await weatherApi.get(loc.lat, loc.lon)
      const v = { ...w, at: Date.now() }
      try { localStorage.setItem(KEY, JSON.stringify(v)) } catch { /* private mode */ }
      widgetSync({ uv: w.uv_max ?? w.uv_now, uvLevel: w.level, uvDay: localDay() })
      setWx(v); setState('ok')
    } catch (e) {
      setState(e?.code === 1 || e?.off ? 'denied' : !navigator.onLine ? 'offline' : 'error')
    }
  }, [])
  useEffect(() => {
    const fresh = wx && Date.now() - wx.at < 30 * 60000
    if (fresh) { setState('ok'); return undefined }
    let gone = false
    ;(async () => {
      let granted = false
      try { granted = (await navigator.permissions?.query({ name: 'geolocation' }))?.state === 'granted' } catch { /* older webviews */ }
      if (!gone) load(granted)
    })()
    const on = () => load(false)
    window.addEventListener('online', on)
    return () => { gone = true; window.removeEventListener('online', on) }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const [open, setOpen] = useState(false)
  const show = wx && ['ok', 'offline', 'error', 'loading'].includes(state)
  const [grad, dot] = TONE[wx?.tone] || TONE.slate
  const uv = wx?.uv_max ?? wx?.uv_now
  const tips = wx?.tips || []
  return (
    <section className={`overflow-hidden rounded-[22px] ${show ? `bg-gradient-to-r ${grad} text-white` : 'bg-surface text-ink ring-1 ring-line'} px-3 py-2.5 shadow-sm ${className}`} data-testid="weather-card" aria-label="UV and weather today">
      {show ? (
        <>
          <div className="flex items-center gap-2.5">
            <span className="flex h-10 w-10 flex-none items-center justify-center rounded-[14px] bg-white/20"><Sun className="wx-sun h-6 w-6" /></span>
            <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="min-w-0 flex-1 text-left" data-testid="weather-toggle">
              <p className="flex items-baseline gap-1.5 leading-tight"><b className="text-[17px] font-extrabold" data-testid="weather-uv">UV {uv == null ? '–' : Math.round(uv)}</b><span className="truncate text-[13px] font-bold">{wx.level}</span></p>
              <p className="truncate text-[12px] font-semibold text-white/90">
                {[wx.temperature != null && `${Math.round(wx.temperature)}°C`, wx.humidity != null && `${Math.round(wx.humidity)}% humid`, state !== 'ok' && (state === 'loading' ? 'updating…' : `offline · ${ago(wx.at)}`)].filter(Boolean).join(' · ')}
              </p>
            </button>
            <button type="button" onClick={() => { locationTap(); load(true) }} className="press flex h-8 w-8 flex-none items-center justify-center rounded-full bg-white/15" aria-label="Refresh">
              {state === 'loading' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
            </button>
          </div>
          {tips.length > 0 && (
            <button type="button" onClick={() => setOpen((o) => !o)} className="mt-2 block w-full text-left" aria-label={open ? 'Fewer tips' : 'All tips'}>
              <ul className="space-y-1">
                {(open ? tips.slice(0, 4) : tips.slice(0, 1)).map((t) => <li key={t} className={`flex gap-2 text-[12.5px] font-semibold leading-snug ${open ? '' : 'items-center'}`}><span className={`h-1.5 w-1.5 flex-none rounded-full ${dot} ${open ? 'mt-[6px]' : ''}`} /><span className={open ? '' : 'truncate'}>{t}</span></li>)}
              </ul>
              {tips.length > 1 && <span className="mt-1 block text-[11.5px] font-extrabold text-white/85">{open ? 'Show less' : `+${tips.length - 1} more tip${tips.length > 2 ? 's' : ''}`}</span>}
            </button>
          )}
        </>
      ) : (
        <div className="flex items-center gap-2.5">
          <span className="flex h-10 w-10 flex-none items-center justify-center rounded-[14px] bg-amber-400/15 text-amber-600 dark:text-amber-300">{state === 'offline' ? <CloudOff className="h-5 w-5" /> : <Sun className="h-5 w-5" />}</span>
          <div className="min-w-0 flex-1">
            <p className="text-[14px] font-extrabold leading-tight">UV & skin tips today</p>
            <p className="truncate text-[12px] text-muted" data-testid="weather-msg">{state === 'denied' ? 'Location is off for SkinFair' : state === 'offline' ? 'You are offline' : 'Uses your rough location, never stored'}</p>
          </div>
          {state !== 'offline' && (
            <button type="button" onClick={() => { locationTap(); load(true) }} className="press flex flex-none items-center gap-1.5 rounded-full bg-brand-600 px-3 py-1.5 text-[12.5px] font-extrabold text-white" data-testid="weather-show">
              {state === 'loading' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <MapPin className="h-3.5 w-3.5" />}{state === 'denied' ? 'Turn on' : 'Show'}
            </button>
          )}
        </div>
      )}
    </section>
  )
}
