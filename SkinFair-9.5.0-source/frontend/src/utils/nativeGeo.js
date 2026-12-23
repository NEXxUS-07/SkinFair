// Android app: route navigator.geolocation through the phone's own location service (Google fused location via
// @capacitor/geolocation). The WebView's built-in location is slower and often only gives a rough network fix;
// this asks for the precise-location permission properly and uses GPS + Wi-Fi together.
import { Capacitor } from '@capacitor/core'
import { Geolocation } from '@capacitor/geolocation'

const toPos = (p) => ({
  coords: {
    latitude: p.coords.latitude, longitude: p.coords.longitude, accuracy: p.coords.accuracy,
    altitude: p.coords.altitude ?? null, altitudeAccuracy: p.coords.altitudeAccuracy ?? null,
    heading: p.coords.heading ?? null, speed: p.coords.speed ?? null,
  },
  timestamp: p.timestamp || Date.now(),
})
const toErr = (e) => {
  const m = String(e?.message || e || '')
  return { code: /denied|permission/i.test(m) ? 1 : /time/i.test(m) ? 3 : 2, off: /is off|disabled|not enabled/i.test(m), message: m || 'Location unavailable' }
}

let asked = null
async function ensurePermission() {
  if (!asked) {
    asked = (async () => {
      let s = await Geolocation.checkPermissions().catch(() => null)
      if (s?.location !== 'granted') s = await Geolocation.requestPermissions({ permissions: ['location', 'coarseLocation'] })
      if (s?.location !== 'granted' && s?.coarseLocation !== 'granted') throw new Error('Location permission denied')
    })()
    asked.catch(() => { asked = null })   // ask again next time if refused
  }
  return asked
}

// 10.3: phone location switched off -> Android's own "Turn on location?" popup (one tap). The location plugin
// throws when location is off, so this runs BEFORE the permission check. All callers share one popup; a refusal
// is remembered for a minute so background callers (UV card) do not pop it up again, but a tap always asks.
let pending = null
let refusedAt = 0
export async function ensureLocationOn({ user = false } = {}) {
  if (Capacitor.getPlatform() !== 'android' || !Capacitor.isPluginAvailable('LocationSettings')) return true
  const ls = Capacitor.registerPlugin('LocationSettings')
  if ((await ls.status()).enabled) return true
  if (pending) return pending
  if (!user && Date.now() - refusedAt < 60000) return false
  pending = ls.ensureOn().then((r) => { if (!r.enabled) refusedAt = Date.now(); return !!r.enabled }).finally(() => { pending = null })
  return pending
}
let userAsk = false
/** Mark the next location request as started by a tap (FindCare "Use my live location"). */
export const locationTap = () => { userAsk = true }
const gpsOn = () => {
  const user = userAsk; userAsk = false
  return ensureLocationOn({ user }).catch(() => true).then((on) => { if (!on) throw new Error('Location is off on this phone') })
}

export function installNativeGeolocation() {
  // only where the plugin has a native side (Android / iOS): elsewhere it falls back to navigator.geolocation itself,
  // and replacing that would make it call itself
  if (!['android', 'ios'].includes(Capacitor.getPlatform())) return
  const watches = new Map()
  let n = 0
  const geo = {
    getCurrentPosition(ok, fail, o = {}) {
      gpsOn().then(ensurePermission)
        .then(() => Geolocation.getCurrentPosition({ enableHighAccuracy: !!o.enableHighAccuracy, timeout: o.timeout ?? 20000,
          maximumAge: o.maximumAge ?? 0 }))
        .then((p) => ok(toPos(p)), (e) => fail?.(toErr(e)))
    },
    watchPosition(ok, fail, o = {}) {
      const id = ++n
      watches.set(id, null)
      gpsOn().then(ensurePermission)
        .then(() => Geolocation.watchPosition({ enableHighAccuracy: o.enableHighAccuracy ?? true, timeout: o.timeout ?? 30000,
          maximumAge: o.maximumAge ?? 0, minimumUpdateInterval: 2000 }, (p, e) => {
          if (e) fail?.(toErr(e)); else if (p) ok(toPos(p))
        }))
        .then((cid) => {
          if (!watches.has(id)) Geolocation.clearWatch({ id: cid }).catch(() => {})   // cleared before it started
          else watches.set(id, cid)
        }, (e) => fail?.(toErr(e)))
      return id
    },
    clearWatch(id) {
      const cid = watches.get(id)
      watches.delete(id)
      if (cid) Geolocation.clearWatch({ id: cid }).catch(() => {})
    },
  }
  try { Object.defineProperty(navigator, 'geolocation', { value: geo, configurable: true }) } catch { /* keep the WebView one */ }
}
