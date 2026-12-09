import { useEffect, useRef, useState } from 'react'
import { useAuth } from '../context/AuthContext'
import { ChevronDown, Cloud, CloudDrizzle, CloudFog, CloudLightning, CloudRain, CloudSnow, CloudSun, Droplets, Leaf, MapPin, Moon, RefreshCw, Sun, Sunrise, Sunset, Thermometer, Wind } from 'lucide-react'
import { careApi } from '../utils/api'
import { PHONE, fastLocate } from '../utils/location'

export const ICONS = { sun: Sun, 'cloud-sun': CloudSun, cloud: Cloud, fog: CloudFog, drizzle: CloudDrizzle, rain: CloudRain, snow: CloudSnow, storm: CloudLightning }
const UV_COLOR = { low: '#16a34a', moderate: '#ca8a04', high: '#ea580c', 'very high': '#dc2626', extreme: '#7c3aed' }
const AQI_COLOR = { good: '#16a34a', moderate: '#ca8a04', 'unhealthy for sensitive groups': '#ea580c', unhealthy: '#dc2626', 'very unhealthy': '#7c3aed', hazardous: '#7f1d1d' }
// deep enough everywhere for white text (WCAG AA), in light and dark mode
const SKY = { sun: 'from-sky-500 to-amber-500', 'cloud-sun': 'from-sky-600 to-sky-400', cloud: 'from-slate-600 to-slate-500', fog: 'from-slate-600 to-slate-500',
  drizzle: 'from-slate-700 to-sky-600', rain: 'from-slate-700 to-sky-700', snow: 'from-sky-600 to-slate-500', storm: 'from-slate-800 to-indigo-600' }
const REFRESH_MS = 10 * 60 * 1000
const hhmm = (s) => (s ? s.slice(11, 16) : '')   // Open-Meteo gives local time of the place
const dayName = (s, i) => (i === 0 ? 'Today' : i === 1 ? 'Tomorrow' : new Date(`${s}T12:00`).toLocaleDateString(undefined, { weekday: 'short' }))
const r0 = (v) => (v == null ? '–' : Math.round(v))
const WIND_DIRS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW']
const uvBand = (v) => { const r = Math.round(v ?? 0); return r < 3 ? 'low' : r < 6 ? 'moderate' : r < 8 ? 'high' : r < 11 ? 'very high' : 'extreme' }

function Stat({ icon: Icon, label, value, color }) {
  return (
    <div className="flex min-w-0 items-center gap-2 rounded-2xl bg-surface2 px-3 py-2">
      <Icon className="h-4 w-4 flex-none" style={color ? { color } : undefined} />
      <div className="min-w-0"><p className="text-[10px] font-bold uppercase tracking-wide text-muted">{label}</p>
        <p className="text-sm font-bold leading-tight text-ink" style={color ? { color } : undefined}>{value}</p></div>
    </div>
  )
}

/** Live weather where you are (or at `at` = [lat, lon]): temperature, feels-like, humidity, wind, UV, air quality,
 *  the next 12 hours and 3 days, with skin-care advice for the conditions. Refreshes every 10 minutes.
 *  Falls back to the UV-only card if the weather service is unavailable. */
function WeatherCardInner({ className = '', at = null }) {
  const [place, setPlace] = useState(null)   // { lat, lon, city }
  const [w, setW] = useState(null)
  const [uvOnly, setUvOnly] = useState(null)
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState(false)
  const lastKey = useRef('')

  // where: the given point, or a fast location (last known place at once, then better fixes)
  useEffect(() => {
    if (at) { setPlace({ lat: at[0], lon: at[1] }); return undefined }
    let alive = true
    fastLocate((l) => { if (alive) setPlace((p) => ({ ...l, city: l.city || p?.city })) }, { useGps: PHONE })
    return () => { alive = false }
  }, [at?.[0], at?.[1]]) // eslint-disable-line react-hooks/exhaustive-deps

  const load = async (force = false) => {
    if (!place) return
    const key = `${place.lat.toFixed(2)},${place.lon.toFixed(2)}`
    if (!force && key === lastKey.current) return
    lastKey.current = key
    setBusy(true)
    try { setW(await careApi.weather(place.lat, place.lon)); setUvOnly(null) } catch {
      try { if (!w) setUvOnly(await careApi.uv(place.lat, place.lon)) } catch { /* nothing to show */ }
    } finally { setBusy(false) }
  }
  useEffect(() => { load() }, [place]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const t = setInterval(() => load(true), REFRESH_MS)
    const vis = () => { if (document.visibilityState === 'visible' && w && Date.now() / 1000 - w.updated > REFRESH_MS / 1000) load(true) }
    document.addEventListener('visibilitychange', vis)
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', vis) }
  }, [place, w]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!w && uvOnly) {
    const c = UV_COLOR[uvOnly.level] || '#ca8a04'
    return (
      <div className={`flex items-center gap-4 rounded-3xl bg-surface p-4 shadow-card ring-1 ring-black/[.03] dark:ring-line ${className}`}>
        <div className="relative flex h-16 w-16 flex-none items-center justify-center rounded-2xl text-white" style={{ background: c }}>
          <Sun className="absolute h-14 w-14 opacity-20" /><span className="text-2xl font-extrabold tabular-nums">{r0(uvOnly.today_max ?? uvOnly.now)}</span>
        </div>
        <div className="min-w-0"><p className="text-xs font-bold uppercase tracking-wide" style={{ color: c }}>UV index today · {uvOnly.level}</p>
          <p className="mt-0.5 text-sm text-ink2">{uvOnly.advice}</p></div>
      </div>
    )
  }
  if (!w) {
    return (
      <div className={`animate-pulse rounded-3xl bg-surface p-4 shadow-card ring-1 ring-black/[.03] dark:ring-line ${className}`} aria-label="Loading weather">
        <div className="flex items-center gap-3"><div className="h-14 w-14 rounded-2xl bg-surface2" /><div className="space-y-2"><div className="h-5 w-24 rounded bg-surface2" /><div className="h-3 w-40 rounded bg-surface2" /></div></div>
      </div>
    )
  }
  const n = w.now
  const Icon = !n.is_day && n.icon === 'sun' ? Moon : ICONS[n.icon] || Cloud
  const uvC = UV_COLOR[w.uv.level]
  const aqC = AQI_COLOR[w.air.level]
  const today = w.days[0]
  return (
    <div className={`overflow-hidden rounded-3xl bg-surface shadow-card ring-1 ring-black/[.03] dark:ring-line ${className}`} data-testid="weather-card">
      <div className={`relative bg-gradient-to-br ${n.is_day ? SKY[n.icon] || SKY.cloud : 'from-indigo-900 to-slate-700'} p-4 text-white`}>
        <Icon className="absolute -right-3 -top-3 h-28 w-28 opacity-25" />
        <div className="relative flex items-start justify-between gap-3">
          <div>
            <p className="flex items-center gap-1 text-[11px] font-bold uppercase tracking-wide text-white/85">
              <span className="relative flex h-2 w-2"><span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-white/80" /><span className="relative inline-flex h-2 w-2 rounded-full bg-white" /></span>
              Live weather{place?.city ? <><MapPin className="ml-1 h-3 w-3" />{place.city}</> : null}
            </p>
            <p className="mt-1 text-5xl font-extrabold leading-none tabular-nums drop-shadow-sm">{r0(n.temp)}°</p>
            <p className="mt-1 text-sm font-semibold">{n.text} · feels {r0(n.feels)}°</p>
            {today && <p className="text-xs text-white/85">H {r0(today.max)}° · L {r0(today.min)}°</p>}
          </div>
          <button type="button" onClick={() => load(true)} disabled={busy} title="Refresh" aria-label="Refresh weather"
            className="rounded-xl bg-white/20 p-2 backdrop-blur transition hover:bg-white/30 disabled:opacity-60">
            <RefreshCw className={`h-4 w-4 ${busy ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>
      <div className="space-y-3 p-4">
        <div className="grid grid-cols-2 gap-2">
          <Stat icon={Droplets} label="Humidity" value={`${r0(n.humidity)}%`} />
          <Stat icon={Wind} label="Wind" value={`${r0(n.wind)} km/h ${n.wind_dir != null ? WIND_DIRS[Math.round(n.wind_dir / 45) % 8] : ''}`} />
          <Stat icon={Sun} label={`UV ${w.uv.level || ''}`} value={`${r0(n.uv)} now · ${r0(w.uv.today_max)} peak`} color={uvC} />
          <Stat icon={Leaf} label="Air quality" value={w.air.aqi != null ? `${w.air.aqi} · ${w.air.level}` : 'n/a'} color={aqC} />
        </div>
        <div className="rounded-2xl bg-accent-soft p-3 text-sm text-ink">
          <p className="text-[11px] font-bold uppercase tracking-wide text-accent">Skin advice for this weather</p>
          <p className="mt-0.5">{w.tips[0]}</p>
          {open && w.tips.slice(1).map((t) => <p key={t} className="mt-1.5 border-t border-black/5 pt-1.5 dark:border-white/10">{t}</p>)}
        </div>
        {open && (
          <>
            <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1" aria-label="Next hours">
              {w.hours.map((h, i) => {
                const HI = ICONS[h.icon] || Cloud
                return (
                  <div key={h.time} className="flex w-14 flex-none flex-col items-center rounded-2xl bg-surface2 py-2 text-xs">
                    <span className="font-semibold text-muted">{i === 0 ? 'Now' : hhmm(h.time)}</span>
                    <HI className="my-1 h-4 w-4 text-ink2" />
                    <span className="font-bold text-ink">{r0(h.temp)}°</span>
                    {h.rain != null && h.rain >= 20 && <span className="text-[10px] font-semibold text-sky-600 dark:text-sky-400">{h.rain}%</span>}
                  </div>
                )
              })}
            </div>
            <div className="divide-y divide-line rounded-2xl bg-surface2 text-sm">
              {w.days.map((d, i) => {
                const DI = ICONS[d.icon] || Cloud
                return (
                  <div key={d.date} className="flex items-center gap-3 px-3 py-2">
                    <span className="w-20 font-semibold text-ink">{dayName(d.date, i)}</span>
                    <DI className="h-4 w-4 text-ink2" />
                    <span className="flex-1 truncate text-ink2">{d.text}{d.rain >= 30 ? ` · ${d.rain}% rain` : ''}</span>
                    <span className="text-xs font-semibold" style={{ color: UV_COLOR[uvBand(d.uv_max)] }}>UV {r0(d.uv_max)}</span>
                    <span className="w-16 text-right font-bold tabular-nums text-ink">{r0(d.max)}° <span className="font-medium text-muted">{r0(d.min)}°</span></span>
                  </div>
                )
              })}
            </div>
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
              {today?.sunrise && <span className="flex items-center gap-1"><Sunrise className="h-3.5 w-3.5" />{hhmm(today.sunrise)}</span>}
              {today?.sunset && <span className="flex items-center gap-1"><Sunset className="h-3.5 w-3.5" />{hhmm(today.sunset)}</span>}
              <span className="flex items-center gap-1"><Thermometer className="h-3.5 w-3.5" />{r0(n.pressure)} hPa</span>
              {w.air.pm2_5 != null && <span>PM2.5 {r0(w.air.pm2_5)} µg/m³</span>}
            </div>
          </>
        )}
        <div className="flex items-center justify-between text-[11px] text-muted">
          <span>Updated {hhmm(n.time)} local · {w.source}</span>
          <button type="button" onClick={() => setOpen((v) => !v)} className="flex items-center gap-1 font-semibold text-accent hover:underline">
            {open ? 'Less' : 'Hourly, 3 days & all tips'}<ChevronDown className={`h-3.5 w-3.5 transition ${open ? 'rotate-180' : ''}`} />
          </button>
        </div>
      </div>
    </div>
  )
}

/** Hidden when an administrator switched this feature off for the user's role (Admin → Features per role). */
export default function WeatherCard(props) {
  const { can } = useAuth()
  return can('weather') ? <WeatherCardInner {...props} /> : null
}
