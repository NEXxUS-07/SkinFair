import { careApi } from './api'

/** Fast location: answer at once from the last known place (kept on this device only), then a quick rough fix,
 *  then precise GPS. Each better answer is passed to onUpdate({ lat, lon, accuracy, source, city }). */
const KEY = 'skinfair.lastLocation'
export const PHONE = typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches

export function lastKnown(maxAgeMs = 6 * 3600 * 1000) {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || 'null')
    return v && Date.now() - v.at < maxAgeMs ? v : null
  } catch { return null }
}

export function remember(loc) {
  try { localStorage.setItem(KEY, JSON.stringify({ ...loc, at: Date.now() })) } catch { /* private mode */ }
}

export function forgetLocation() {
  try { localStorage.removeItem(KEY) } catch { /* ignore */ }
}

const gps = (high, timeout, maximumAge) => new Promise((resolve, reject) => {
  if (!navigator.geolocation) { reject(new Error('no geolocation')); return }
  navigator.geolocation.getCurrentPosition(
    (p) => resolve({ lat: p.coords.latitude, lon: p.coords.longitude, accuracy: Math.round(p.coords.accuracy), source: 'gps' }),
    reject, { enableHighAccuracy: high, timeout, maximumAge })
})

/** Precise GPS: keeps listening and passes on every better fix until it is within `goal` metres or `maxMs` passes
 *  (the first satellite fix is often 50-500 m off and tightens over a few seconds). */
export const preciseFix = (onFix, { goal = 20, maxMs = 25000 } = {}) => new Promise((resolve) => {
  if (!navigator.geolocation) { resolve(null); return }
  let best = null
  let id = null
  const done = () => { clearTimeout(t); if (id != null) navigator.geolocation.clearWatch(id); resolve(best) }
  const t = setTimeout(done, maxMs)
  id = navigator.geolocation.watchPosition((p) => {
    const l = { lat: p.coords.latitude, lon: p.coords.longitude, accuracy: Math.round(p.coords.accuracy), source: 'gps' }
    if (!best || l.accuracy < best.accuracy) { best = l; onFix?.(l) }
    if (l.accuracy <= goal) done()
  }, () => { if (!best) done() }, { enableHighAccuracy: true, timeout: maxMs, maximumAge: 0 })
})

/** true when `next` should replace `cur`: more accurate, or `cur` is old, or we clearly moved further than both errors */
export function better(next, cur, curAt = 0) {
  if (!cur) return true
  const na = next.accuracy ?? 1e9
  const ca = cur.accuracy ?? 1e9
  if (na <= ca) return true
  if (Date.now() - curAt > 60000) return true
  const moved = kmBetween([cur.lat, cur.lon], [next.lat, next.lon]) * 1000
  return moved > na + ca
}

export function kmBetween(a, b) {
  const R = 6371
  const dLat = ((b[0] - a[0]) * Math.PI) / 180
  const dLon = ((b[1] - a[1]) * Math.PI) / 180
  const x = Math.sin(dLat / 2) ** 2 + Math.cos((a[0] * Math.PI) / 180) * Math.cos((b[0] * Math.PI) / 180) * Math.sin(dLon / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(x))
}

/** Runs the steps in parallel; onUpdate gets each answer that is more accurate than the previous one.
 *  Resolves with the best answer (or null). useGps=false: internet-address location only (desktop app).
 *  On a phone the internet-address location is NOT used while GPS works: it is found by the server, i.e. it is the
 *  computer's location, not the phone's. It is only a last resort when the phone gives no location at all. */
export async function fastLocate(onUpdate, { useGps = true, cached = true } = {}) {
  let best = null
  const offer = (l) => {
    if (!l) return
    if (best && (l.accuracy ?? 1e9) >= (best.accuracy ?? 1e9) && best.source !== 'cache') return
    best = l
    if (l.source !== 'cache') remember(l)
    onUpdate?.(l)
  }
  if (cached) { const c = lastKnown(useGps ? 1800 * 1000 : undefined); if (c) offer({ ...c, source: 'cache' }) }
  const ipLookup = () => careApi.locate().then((r) => ({ lat: r.lat, lon: r.lon, accuracy: (r.accuracy_km || 10) * 1000, source: 'ip',
    city: [r.city, r.country].filter(Boolean).join(', ') })).catch(() => null)
  if (!useGps || !navigator.geolocation) { offer(await ipLookup()); return best }
  // a rough fix in about a second (Wi-Fi / cell / recent fix), then precise GPS that tightens until about 20 m
  const rough = gps(false, 5000, 120000).then(offer).catch(() => {})
  const precise = preciseFix(offer)
  await Promise.all([rough, precise])
  if (!best || best.source === 'cache') offer(await ipLookup())
  return best
}
