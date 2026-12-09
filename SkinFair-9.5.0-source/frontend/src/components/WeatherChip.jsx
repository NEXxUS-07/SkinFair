import { useEffect, useState } from 'react'
import { Cloud, Moon } from 'lucide-react'
import WeatherCard, { ICONS } from './WeatherCard'
import { Modal } from './ui'
import { useAuth } from '../context/AuthContext'
import { careApi } from '../utils/api'
import { PHONE, fastLocate } from '../utils/location'

const REFRESH_MS = 15 * 60 * 1000
let cache = null          // { at, w } shared by every chip on the page
let loading = null

function load(force = false) {
  if (!force && cache && Date.now() - cache.at < REFRESH_MS) return Promise.resolve(cache.w)
  if (loading) return loading
  loading = new Promise((resolve) => {
    let done = false
    fastLocate((l) => {
      if (done || !l) return
      done = true
      careApi.weather(l.lat, l.lon).then((w) => { cache = { at: Date.now(), w: { ...w, city: l.city } }; resolve(cache.w) })
        .catch(() => resolve(cache?.w || null))
    }, { useGps: PHONE })
    setTimeout(() => { if (!done) resolve(cache?.w || null) }, 20000)
  }).finally(() => { loading = null })
  return loading
}

/** Phone header: the weather as a small icon and temperature next to the time. Tap it for the full weather card
 *  (humidity, wind, UV, air quality, the next hours and days, skin advice). Refreshes every 15 minutes, never while
 *  the app is in the background. */
export default function WeatherChip() {
  const { can } = useAuth()
  const [w, setW] = useState(cache?.w || null)
  const [open, setOpen] = useState(false)
  const on = can('weather')
  useEffect(() => {
    if (!on) return undefined
    let alive = true
    const get = (f) => load(f).then((x) => { if (alive && x) setW(x) })
    get(false)
    const t = setInterval(() => { if (!document.hidden) get(true) }, REFRESH_MS)
    return () => { alive = false; clearInterval(t) }
  }, [on])
  if (!on || !w?.now) return null
  const n = w.now
  const Icon = !n.is_day && n.icon === 'sun' ? Moon : ICONS[n.icon] || Cloud
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} data-testid="weather-chip"
        aria-label={`Weather: ${Math.round(n.temp)} degrees, ${n.text}. Open the weather`}
        className="inline-flex flex-none items-center gap-0.5 rounded-full bg-sky-500/10 px-1.5 py-px font-bold text-sky-700 dark:text-sky-300">
        <Icon className="h-3 w-3" /><span className="tabular-nums">{Math.round(n.temp)}°</span>
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title={w.city ? `Weather · ${w.city}` : 'Weather'}>
        <div className="p-3"><WeatherCard /></div>
      </Modal>
    </>
  )
}
