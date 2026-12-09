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
  return { code: /denied|permission/i.test(m) ? 1 : /time/i.test(m) ? 3 : 2, message: m || 'Location unavailable' }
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

export function installNativeGeolocation() {
  // only where the plugin has a native side (Android / iOS): elsewhere it falls back to navigator.geolocation itself,
  // and replacing that would make it call itself
  if (!['android', 'ios'].includes(Capacitor.getPlatform())) return
  const watches = new Map()
  let n = 0
  const geo = {
    getCurrentPosition(ok, fail, o = {}) {
      ensurePermission()
        .then(() => Geolocation.getCurrentPosition({ enableHighAccuracy: !!o.enableHighAccuracy, timeout: o.timeout ?? 20000,
          maximumAge: o.maximumAge ?? 0 }))
        .then((p) => ok(toPos(p)), (e) => fail?.(toErr(e)))
    },
    watchPosition(ok, fail, o = {}) {
      const id = ++n
      watches.set(id, null)
      ensurePermission()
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
