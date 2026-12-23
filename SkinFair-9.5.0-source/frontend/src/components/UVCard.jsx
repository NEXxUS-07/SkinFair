import { useCallback, useEffect, useState } from 'react'
import { CloudOff, Droplets, Loader2, MapPin, RefreshCw, Sun, Thermometer } from 'lucide-react'
import { weatherApi } from '../utils/api'
import { lastKnown, remember } from '../utils/location'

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
      setWx(v); setState('ok')
    } catch (e) {
      setState(e?.code === 1 ? 'denied' : !navigator.onLine ? 'offline' : 'error')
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

  const show = wx && ['ok', 'offline', 'error', 'loading'].includes(state)
  const [grad, dot] = TONE[wx?.tone] || TONE.slate
  const uv = wx?.uv_max ?? wx?.uv_now
  return (
    <section className={`overflow-hidden rounded-[28px] ${show ? `bg-gradient-to-br ${grad} text-white` : 'bg-surface text-ink ring-1 ring-line'} p-4 shadow-sm ${className}`} data-testid="weather-card" aria-label="UV and weather today">
      {show ? (
        <>
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <span className="relative flex h-14 w-14 flex-none items-center justify-center rounded-2xl bg-white/20 ring-1 ring-white/30">
                <Sun className="wx-sun h-8 w-8" />
              </span>
              <div>
                <p className="text-[11px] font-extrabold uppercase tracking-[.14em] text-white/80">UV today</p>
                <p className="text-[24px] font-extrabold leading-none" data-testid="weather-uv">{uv == null ? '–' : Math.round(uv)} <span className="text-[15px]">{wx.level}</span></p>
              </div>
            </div>
            <button type="button" onClick={() => load(true)} className="press flex h-9 w-9 flex-none items-center justify-center rounded-full bg-white/15" aria-label="Refresh">
              {state === 'loading' ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
            </button>
          </div>
          <div className="mt-3 flex flex-wrap gap-2 text-[12.5px] font-bold">
            {wx.temperature != null && <span className="flex items-center gap-1 rounded-full bg-black/15 px-2.5 py-1"><Thermometer className="h-3.5 w-3.5" />{Math.round(wx.temperature)}°C</span>}
            {wx.humidity != null && <span className="flex items-center gap-1 rounded-full bg-black/15 px-2.5 py-1"><Droplets className="h-3.5 w-3.5" />{Math.round(wx.humidity)}% humid</span>}
            {state !== 'ok' && <span className="flex items-center gap-1 rounded-full bg-black/25 px-2.5 py-1" data-testid="weather-stale"><CloudOff className="h-3.5 w-3.5" />{state === 'loading' ? 'Updating…' : `Offline · ${ago(wx.at)}`}</span>}
          </div>
          <ul className="mt-3 space-y-1.5">
            {(wx.tips || []).slice(0, 4).map((t) => <li key={t} className="flex gap-2 text-[13px] font-semibold leading-snug"><span className={`mt-[7px] h-1.5 w-1.5 flex-none rounded-full ${dot}`} />{t}</li>)}
          </ul>
        </>
      ) : (
        <div className="flex items-center gap-3">
          <span className="flex h-12 w-12 flex-none items-center justify-center rounded-2xl bg-amber-400/15 text-amber-600 dark:text-amber-300">{state === 'offline' ? <CloudOff className="h-6 w-6" /> : <Sun className="h-6 w-6" />}</span>
          <div className="min-w-0 flex-1">
            <p className="text-[15px] font-extrabold">UV & skin tips for today</p>
            <p className="text-[12.5px] text-muted" data-testid="weather-msg">{state === 'denied' ? 'Location is off for SkinFair. Turn it on in settings to see your UV.' : state === 'offline' ? 'You are offline. Connect to see today\'s UV.' : 'Uses your rough location (about 10 km), never stored.'}</p>
          </div>
          {state !== 'offline' && (
            <button type="button" onClick={() => load(true)} className="press flex flex-none items-center gap-1.5 rounded-full bg-brand-600 px-3.5 py-2 text-[13px] font-extrabold text-white" data-testid="weather-show">
              {state === 'loading' ? <Loader2 className="h-4 w-4 animate-spin" /> : <MapPin className="h-4 w-4" />}{state === 'denied' ? 'Try again' : 'Show'}
            </button>
          )}
        </div>
      )}
    </section>
  )
}
