import { useEffect, useState } from 'react'

/** Date and time settings (Settings -> Appearance -> Date & time), kept on this device. */
const KEY = 'skinfair_time'
const listeners = new Set()
const read = () => { try { return { hour12: 'auto', tz: 'auto', seconds: true, ...JSON.parse(localStorage.getItem(KEY) || '{}') } } catch { return { hour12: 'auto', tz: 'auto', seconds: true } } }
let current = read()

export const getTimeSettings = () => current
export function setTimeSettings(patch) {
  current = { ...current, ...patch }
  try { localStorage.setItem(KEY, JSON.stringify(current)) } catch { /* storage blocked */ }
  listeners.forEach((f) => f(current))
}
export function useTimeSettings() {
  const [s, set] = useState(current)
  useEffect(() => { listeners.add(set); return () => listeners.delete(set) }, [])
  return s
}

/** Options shared by every date/time shown in the app: the chosen time zone and 12/24-hour clock. */
export function tzOptions(s = current) {
  const o = {}
  if (s.tz && s.tz !== 'auto') o.timeZone = s.tz
  if (s.hour12 !== 'auto') o.hour12 = s.hour12 === '12'
  return o
}
/** 9.13: a server time without a zone ("2026-12-23T10:00:00", from older servers) is UTC, not local time. */
export function parseTime(s) {
  if (s instanceof Date || typeof s === 'number' || s == null) return new Date(s)
  const t = String(s)
  return new Date(/T\d{2}:\d{2}/.test(t) && !/(Z|[+-]\d{2}:?\d{2})$/.test(t) ? `${t}Z` : t)
}
export const deviceTimeZone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone } catch { return 'UTC' } }
export const timeZones = () => { try { return Intl.supportedValuesOf('timeZone') } catch { return ['UTC', deviceTimeZone()] } }

/** A clock that ticks every second (or minute), updating when the settings change. */
export function useNow(everySeconds = 1) {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    let t
    const tick = () => { if (!document.hidden) setNow(new Date()); t = setTimeout(tick, everySeconds * 1000 - (Date.now() % (everySeconds * 1000))) }
    t = setTimeout(tick, everySeconds * 1000 - (Date.now() % (everySeconds * 1000)))
    const vis = () => { if (!document.hidden) setNow(new Date()) }
    document.addEventListener('visibilitychange', vis)
    return () => { clearTimeout(t); document.removeEventListener('visibilitychange', vis) }
  }, [everySeconds])
  return now
}
