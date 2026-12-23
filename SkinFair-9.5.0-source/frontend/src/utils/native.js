// Android app (Capacitor) helpers. In a browser or the desktop app every function here is a safe no-op.
//
// The app's pages are packaged inside the APK and served from http://localhost, so they talk to a SkinFair
// server on another address (the PC on the same Wi-Fi, or a hosted server). Cookies do not work across
// addresses, so the app signs in with tokens: the access token stays in memory, the refresh token in the
// app's private storage (Capacitor Preferences).
import { Capacitor } from '@capacitor/core'

export const isNative = Capacitor.isNativePlatform()
export const platform = Capacitor.getPlatform()

const KEY_SERVER = 'skinfair_server'
const KEY_REFRESH = 'skinfair_refresh'
const KEY_RELAY = 'skinfair_relay'
const KEY_BIOMETRIC = 'skinfair_biometric'
const KEY_KNOWN = 'skinfair_known_servers'   // every address this server was reached at (Wi-Fi, internet, fixed name)
const KEY_SERVER_ID = 'skinfair_server_id'   // the server's stable id, to be sure a new address is the same server
const KEY_PROFILE = 'skinfair_profile'
const KEY_HOME = 'skinfair_home_server'      // the clinic's fixed internet address, if the user changed it
const KEY_DEVICE = 'skinfair_device_id'      // this phone's own random id (an administrator approves each phone once)       // last signed-in profile: the app opens signed in even when offline

let server = ''
// the clinic's fixed internet address (the desktop app runs ngrok on it): the phone app connects there by default,
// and always tries it when looking for the computer again
export const ONLINE_SERVER = (import.meta.env.VITE_ONLINE_SERVER || 'https://garland-speller-applaud.ngrok-free.dev').replace(/\/+$/, '')
// the channel where clinic computers that chose "Go live for phones" announce their address
let home = ''   // the fixed address saved in Settings -> Phone; empty: the built-in ONLINE_SERVER
/** The clinic's fixed internet address: the one saved in Settings, otherwise the one built into the app. */
export const homeServer = () => home || ONLINE_SERVER
export const PUBLIC_CHANNEL = 'skinfair-clinic-5b393183c65394518ac45b489ba91016'
let accessToken = null
let refreshToken = null
let relay = ''   // private channel where the computer announces its current internet address
let known = []
let serverId = ''
let profile = null
let deviceId = ''
export const getDeviceId = () => deviceId

// Note: a Capacitor plugin object must not be the result of an async function (the promise machinery looks for
// a .then method on it, which Capacitor treats as an unknown plugin call), so it is wrapped in an object.
async function prefsModule() {
  const { Preferences } = await import('@capacitor/preferences')
  return { P: Preferences }
}

/** Load the saved server and refresh token (call once before the app renders). */
export async function initNative() {
  if (!isNative) return
  const { P } = await prefsModule()
  // all saved values at once (one bridge round each, in parallel), so the app opens faster
  const [sv, rt, rl, sid, kn, pf, dv, hm] = await Promise.all([KEY_SERVER, KEY_REFRESH, KEY_RELAY, KEY_SERVER_ID, KEY_KNOWN, KEY_PROFILE, KEY_DEVICE, KEY_HOME]
    .map((key) => P.get({ key }).then((r) => r.value).catch(() => null)))
  home = hm ? normalizeServer(hm) : ''
  server = sv || homeServer()
  // an old one-time tunnel address (trycloudflare) never comes back: use the clinic's fixed address instead
  if (/trycloudflare\.com/i.test(server)) server = homeServer()
  refreshToken = rt || null
  relay = rl || ''
  serverId = sid || ''
  try { known = JSON.parse(kn || '[]') } catch { known = [] }
  try { profile = JSON.parse(pf || 'null') } catch { profile = null }
  deviceId = dv || ''
  // open the connection (DNS, TLS) to the server now, while the app draws its first screen
  warmUp(server)
  if (server !== homeServer()) warmUp(homeServer())
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(deviceId)) {
    const b = new Uint8Array(18)
    crypto.getRandomValues(b)
    deviceId = btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
    await P.set({ key: KEY_DEVICE, value: deviceId })
  }
}

/** The last signed-in profile kept on the phone (shown while the server cannot be reached). */
export const savedProfile = () => (refreshToken ? profile : null)
export async function saveProfile(u) {
  if (!isNative) return
  profile = u ? { id: u.id, email: u.email, full_name: u.full_name, role: u.role, avatar_url: u.avatar_url, clinic_id: u.clinic_id } : null
  const { P } = await prefsModule()
  if (profile) await P.set({ key: KEY_PROFILE, value: JSON.stringify(profile) })
  else await P.remove({ key: KEY_PROFILE })
}

async function saveKnown(list) {
  known = [...new Set(list.filter(Boolean).map(normalizeServer))].slice(0, 12)
  const { P } = await prefsModule()
  await P.set({ key: KEY_KNOWN, value: JSON.stringify(known) })
}

/** While connected: remember every address of this server (Wi-Fi, internet), so the phone finds it again by itself. */
export async function learnAddresses(info) {
  if (!isNative || !info) return
  if (info.server_id && info.server_id !== serverId) {
    serverId = info.server_id
    const { P } = await prefsModule()
    await P.set({ key: KEY_SERVER_ID, value: serverId })
  }
  await saveKnown([server, ...(info.urls || []), ...known])
}

async function useAddress(url) {
  server = normalizeServer(url)
  const { P } = await prefsModule()
  await P.set({ key: KEY_SERVER, value: server })
  await saveKnown([server, ...known])
}

/**
 * Find the server again (it restarted, its internet address changed, the phone moved between Wi-Fi and mobile data).
 * Tries the current address and every remembered one at the same time, then the address the computer announced
 * last on its private channel. Only a server with the same id is accepted. Keeps the sign-in.
 * Returns {ok, changed, url}.
 */
export async function findServer() {
  if (!isNative || !server) return { ok: false }
  const same = (r) => r.ok && (!serverId || !r.id || r.id === serverId)
  const fixed = homeServer()
  const tries = [...new Set([server, fixed, ...known].filter(Boolean))]
  const first = await new Promise((resolve) => {
    let left = tries.length
    if (!left) resolve(null)
    tries.forEach((u) => probeServer(u, 6000).then((r) => {
      if (same(r) || (u === fixed && r.ok)) resolve(u)
      else if (--left === 0) resolve(null)
    }))
  })
  if (first) {
    if (first === fixed) {
      const r = await probeServer(first, 6000)
      if (r.id && r.id !== serverId) { serverId = r.id; const { P } = await prefsModule(); await P.set({ key: KEY_SERVER_ID, value: serverId }) }
    }
    const changed = first !== server
    if (changed) await useAddress(first)
    return { ok: true, changed, url: first }
  }
  if (relay) {
    try {
      const r = await fetch(`https://ntfy.sh/${relay}/json?poll=1&since=30d`, { cache: 'no-store' })
      const lines = (await r.text()).trim().split('\n').map((l) => { try { return JSON.parse(l) } catch { return null } })
      const urls = lines.filter((m) => m?.event === 'message' && /^https?:\/\/[\w.-]+(:\d+)?$/.test(m.message || '')).map((m) => m.message)
      for (const u of [...new Set(urls.reverse())].slice(0, 4)) {
        if (u !== server && same(await probeServer(u, 8000))) { await useAddress(u); return { ok: true, changed: true, url: u } }
      }
    } catch { /* no internet */ }
  }
  // no internet, or the computer moved to another network (e.g. both now on the phone's hotspot): look on the
  // networks this phone is on for the same computer
  const { nets } = await localNets()
  const hit = await scanNets(nets.slice(0, 4), async (u, ms) => same(await probeServer(u, ms)), 1500)
  if (hit) { const changed = hit !== server; if (changed) await useAddress(hit); return { ok: true, changed, url: hit } }
  return { ok: false }
}

/**
 * The local networks this phone is on, as "a.b.c" (/24) prefixes, most likely first: the network a gateway is on
 * (when the laptop is the hotspot, the laptop is the gateway), then the phone's own networks (home or clinic Wi-Fi,
 * or this phone's own hotspot that the laptop joined). From the app's LocalNetwork plugin; [] elsewhere.
 */
export async function localNets() {
  if (!isNative) return { nets: [], hosts: [] }
  try {
    const { registerPlugin } = await import('@capacitor/core')
    const r = await registerPlugin('LocalNetwork').addresses()
    const priv = (ip) => /^(10\.\d+|192\.168|172\.(1[6-9]|2\d|3[01]))\.\d+\.\d+$/.test(ip)
    const gws = (r?.gateways || []).filter(priv)
    const own = (r?.addresses || []).map((a) => a.address).filter(priv)
    const net = (ip) => ip.split('.').slice(0, 3).join('.')
    return { nets: [...new Set([...gws.map(net), ...own.map(net)])], hosts: gws }
  } catch { return { nets: [], hosts: [] } }
}

/** The first address on these /24 networks that answers as a SkinFair server (all tried at once), or ''. */
async function scanNets(nets, accept, ms = 1200) {
  for (const n of nets) {
    const urls = []
    for (let h = 1; h < 255; h += 1) urls.push(`http://${n}.${h}:8787`)
    const hit = await new Promise((resolve) => {
      let left = urls.length
      urls.forEach((u) => accept(u, ms).then((ok) => { if (ok) resolve(u); else if (--left === 0) resolve('') }))
    })
    if (hit) return hit
  }
  return ''
}

export const getServer = () => server

// ngrok's free plan shows a "You are about to visit" page to browsers; this header skips it (the app is not a browser)
const NGROK = { 'ngrok-skip-browser-warning': '1' }
function warmUp(url) {
  try { fetch(`${url}/api/health`, { cache: 'no-store', headers: NGROK }).catch(() => {}) } catch { /* ignore */ }
}
export async function setServer(url, channel) {
  server = url ? normalizeServer(url) : ''
  const { P } = await prefsModule()
  if (server) await P.set({ key: KEY_SERVER, value: server })
  else await P.remove({ key: KEY_SERVER })
  if (channel !== undefined) {
    relay = channel || ''
    if (relay) await P.set({ key: KEY_RELAY, value: relay })
    else await P.remove({ key: KEY_RELAY })
  }
  await setTokens(null, null)
  await saveProfile(null)
  if (server) await saveKnown([server]); else await saveKnown([])
  serverId = ''
  await P.remove({ key: KEY_SERVER_ID })
}

/**
 * Save the clinic's fixed internet address (Settings -> Phone), used in place of the one built into the app when
 * looking for the server. The address must answer as a SkinFair server. An empty url goes back to the built-in one.
 * Returns {ok, message, url}.
 */
export async function setHomeServer(url) {
  const { P } = await prefsModule()
  if (!String(url || '').trim()) {
    home = ''
    await P.remove({ key: KEY_HOME })
    return { ok: true, message: 'Using the built-in address.', url: ONLINE_SERVER }
  }
  const u = normalizeServer(url)
  if (!/^https:\/\//.test(u)) return { ok: false, message: 'The fixed internet address must start with https://.' }
  const r = await probeServer(u, 8000)
  if (!r.ok) return { ok: false, message: r.message || 'That address did not answer.' }
  home = u
  await P.set({ key: KEY_HOME, value: home })
  return { ok: true, message: r.message, url: home }
}

/** The private channel name in a desktop QR code (…/get-app#rc=skinfair-…), if any. */
export function relayFrom(text) {
  const m = String(text || '').match(/[#?&]rc=(skinfair-[0-9a-f]{32})/)
  return m ? m[1] : ''
}

/**
 * The free internet address of the computer changes when SkinFair restarts there. If the saved address does not
 * answer, look up the address the computer announced last (ntfy.sh channel from the QR code) and switch to it,
 * keeping the sign-in. Returns the new address, or '' when nothing changed.
 */
export async function rediscoverServer() {
  const r = await findServer()
  return r.ok && r.changed ? r.url : ''
}

/**
 * First start, no QR code: find the clinic by itself.
 *  1. the address a clinic computer announced on the app's channel ("Go live for phones"),
 *  2. a SkinFair on this Wi-Fi (the usual home / clinic / phone-hotspot address ranges, port 8787).
 * onStep(text) reports progress. Returns the server address, or ''.
 */
export async function discoverClinic(onStep = () => {}) {
  const quick = async (u, ms = 1500) => {
    const ctl = new AbortController()
    const t = setTimeout(() => ctl.abort(), ms)
    try { const r = await fetch(`${u}/api/health`, { signal: ctl.signal, cache: 'no-store', headers: NGROK }); return r.ok && 'classifier' in (await r.json()) } catch { return false } finally { clearTimeout(t) }
  }
  // the first of several addresses that answers (all tried at the same time)
  const firstOk = (urls, ms) => new Promise((resolve) => {
    let left = urls.length
    if (!left) resolve('')
    urls.forEach((u) => quick(u, ms).then((ok) => { if (ok) resolve(u); else if (--left === 0) resolve('') }))
  })
  onStep('Looking for your clinic…')
  try {
    const r = await fetch(`https://ntfy.sh/${PUBLIC_CHANNEL}/json?poll=1&since=30d`, { cache: 'no-store' })
    const lines = (await r.text()).trim().split('\n').map((l) => { try { return JSON.parse(l) } catch { return null } })
    const urls = [...new Set(lines.filter((m) => m?.event === 'message').map((m) => m.message || '').reverse())]
    // the computer's Wi-Fi address (same Wi-Fi: direct, works even where the mobile network blocks the internet link)
    const wifi = urls.filter((u) => /^http:\/\/(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)[\d.]+:\d+$/.test(u)).slice(0, 6)
    const web = urls.filter((u) => /^https:\/\/[\w.-]+(:\d+)?$/.test(u)).slice(0, 4)
    const near = await firstOk(wifi, 2500)
    if (near) return near
    const far = await firstOk(web, 8000)
    if (far) return far
  } catch { /* no internet: try the Wi-Fi */ }
  onStep('Looking on this Wi-Fi or hotspot…')
  // first the networks this phone is really on (Wi-Fi, the laptop's hotspot, or this phone's own hotspot)
  const { nets, hosts } = await localNets()
  const gw = await firstOk(hosts.map((h) => `http://${h}:8787`), 2000)   // the laptop is the hotspot
  if (gw) return gw
  const mine = await scanNets(nets, quick)
  if (mine) return mine
  // then the usual home / clinic / hotspot ranges (Linux and Windows hotspots, Android and iPhone hotspots)
  const ranges = ['192.168.1', '192.168.0', '10.42.0', '192.168.137', '192.168.43', '172.20.10', '192.168.29', '192.168.31',
    '192.168.68', '192.168.2', '192.168.10', '192.168.100', '192.168.178', '192.168.50', '192.168.88', '192.168.49',
    '10.0.0', '10.0.1', '10.1.1', '172.16.0'].filter((n) => !nets.includes(n))
  return scanNets(ranges, quick)
}

/** Can this phone reach the internet at all? (to tell "no internet" from "this address is blocked") */
export async function hasInternet() {
  const ctl = new AbortController()
  const t = setTimeout(() => ctl.abort(), 5000)
  try { await fetch('https://ntfy.sh/v1/health', { signal: ctl.signal, cache: 'no-store' }); return true } catch { return false } finally { clearTimeout(t) }
}

/** "192.168.1.49:8787" → "http://192.168.1.49:8787"; also accepts the QR code's skinfair://connect?u=… link. */
export function normalizeServer(input) {
  let s = (input || '').trim()
  const m = s.match(/^skinfair:\/\/connect\?u=(.+)$/i)
  if (m) s = decodeURIComponent(m[1])
  // no http/https typed: a computer on the Wi-Fi (an IP address, localhost, *.local) uses http; an internet name
  // (e.g. xyz.trycloudflare.com or a clinic's domain) always uses https
  if (!/^https?:\/\//i.test(s)) {
    const host = s.split(/[/:]/)[0]
    const local = /^(\d{1,3}\.){3}\d{1,3}$/.test(host) || /^(localhost|.*\.(local|lan|home|internal))$/i.test(host) || !host.includes('.')
    s = `${local ? 'http' : 'https'}://${s}`
  }
  // the desktop QR code opens http://<computer>:8787/get-app: only the address part is the server
  try { const u = new URL(s); return `${u.protocol}//${u.host}` } catch { return s.replace(/\/+$/, '') }
}

export const getAccessToken = () => accessToken
export const getRefreshToken = () => refreshToken
export async function setTokens(access, refresh) {
  accessToken = access || null
  if (refresh !== undefined) {
    refreshToken = refresh || null
    if (isNative) {
      const { P } = await prefsModule()
      if (refreshToken) await P.set({ key: KEY_REFRESH, value: refreshToken })
      else await P.remove({ key: KEY_REFRESH })
    }
  }
}

/** Is the SkinFair server at this address reachable? Returns {ok, message}. */
export async function probeServer(url, timeoutMs = 8000) {
  const base = normalizeServer(url)
  const ctl = new AbortController()
  const t = setTimeout(() => ctl.abort(), timeoutMs)
  try {
    const r = await fetch(`${base}/api/health`, { signal: ctl.signal, cache: 'no-store', headers: NGROK })
    if (r.status === 403) return { ok: false, message: 'The server refused this phone. It only accepts devices on the same Wi-Fi network.' }
    if (!r.ok) return { ok: false, message: `The server answered with an error (${r.status}).` }
    const d = await r.json()
    if (!('classifier' in d)) return { ok: false, message: 'That address is not a SkinFair server.' }
    return { ok: true, id: d.server_id || '', message: d.classifier ? 'Connected.' : 'Connected. The analysis engine is still starting.' }
  } catch {
    if (/trycloudflare\.com/i.test(base)) {
      return { ok: false, message: 'This internet address no longer works: the clinic computer gets a new one each time SkinFair restarts there. Tap "Find my clinic automatically", or scan the QR code shown on the computer again.' }
    }
    if (base.startsWith('https://')) {
      return { ok: false, message: 'Cannot reach this address. Check the spelling, that the phone has internet, and that SkinFair is open on the clinic computer with "Go live for phones" on.' }
    }
    return {
      ok: false,
      message: 'Cannot reach the server. Check that the phone is on the same Wi-Fi as the computer, the computer is awake, SkinFair is open there with "Let phones on my Wi-Fi connect" switched on, and the address is right.',
    }
  } finally { clearTimeout(t) }
}

// ------------------------------------------------------------------ fingerprint / face unlock
export async function biometricEnabled() {
  if (!isNative) return false
  const { P } = await prefsModule()
  return (await P.get({ key: KEY_BIOMETRIC })).value === '1'
}

export async function biometricAvailable() {
  if (!isNative) return false
  try {
    const { BiometricAuth } = await import('@aparajita/capacitor-biometric-auth')
    const r = await BiometricAuth.checkBiometry()
    return r.isAvailable || r.deviceIsSecure
  } catch { return false }
}

export async function setBiometric(on) {
  const { P } = await prefsModule()
  if (on) await P.set({ key: KEY_BIOMETRIC, value: '1' })
  else await P.remove({ key: KEY_BIOMETRIC })
}

/** Ask for the fingerprint / face / device PIN. Resolves true when unlocked. */
export async function unlockWithBiometric() {
  try {
    const { BiometricAuth } = await import('@aparajita/capacitor-biometric-auth')
    await BiometricAuth.authenticate({ reason: 'Unlock SkinFair', cancelTitle: 'Cancel', allowDeviceCredential: true,
      androidTitle: 'Unlock SkinFair', androidSubtitle: 'Use your fingerprint, face or screen lock' })
    return true
  } catch { return false }
}

// ------------------------------------------------------------------ notifications and sharing
export async function nativeNotify(title, body) {
  const { LocalNotifications } = await import('@capacitor/local-notifications')
  const perm = await LocalNotifications.checkPermissions()
  if (perm.display !== 'granted' && (await LocalNotifications.requestPermissions()).display !== 'granted') return
  await LocalNotifications.schedule({ notifications: [{ id: Date.now() % 2147483647, title, body }] })
}

/** 9.13: a notification at a set time, shown by the phone itself (also offline and when SkinFair is closed).
 *  key: a stable text (e.g. "recheck:<id>"), so setting it again replaces the earlier one. */
const nid = (key) => { let h = 0; for (const ch of String(key)) h = (h * 31 + ch.charCodeAt(0)) | 0; return (Math.abs(h) % 2000000000) + 1000 }
export async function scheduleNotice(key, title, body, at) {
  if (!isNative || !(at instanceof Date) || at.getTime() <= Date.now() + 30000) return false
  try {
    const { LocalNotifications } = await import('@capacitor/local-notifications')
    const perm = await LocalNotifications.checkPermissions()
    if (perm.display !== 'granted' && (await LocalNotifications.requestPermissions()).display !== 'granted') return false
    await LocalNotifications.cancel({ notifications: [{ id: nid(key) }] }).catch(() => {})
    await LocalNotifications.schedule({ notifications: [{ id: nid(key), title, body, schedule: { at, allowWhileIdle: true } }] })
    return true
  } catch { return false }
}
/** 9.13: the phone itself reminds about each upcoming appointment the day before (and 1 hour before), also offline. */
export async function syncAppointmentNotices(list) {
  if (!isNative || !Array.isArray(list)) return
  for (const a of list) {
    if (!a?.scheduled_at || a.status !== 'scheduled') continue
    const at = new Date(/(Z|[+-]\d{2}:?\d{2})$/.test(a.scheduled_at) ? a.scheduled_at : `${a.scheduled_at}Z`)
    const time = at.toLocaleString(undefined, { weekday: 'long', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
    await scheduleNotice(`appt-day:${a.id}`, 'Appointment tomorrow', `Your skin check-up is on ${time}.`, new Date(at.getTime() - 864e5))
    await scheduleNotice(`appt-hour:${a.id}`, 'Appointment in 1 hour', `Your skin check-up starts at ${at.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}.`, new Date(at.getTime() - 36e5))
  }
}
export async function cancelNotice(key) {
  if (!isNative) return
  try { const { LocalNotifications } = await import('@capacitor/local-notifications'); await LocalNotifications.cancel({ notifications: [{ id: nid(key) }] }) } catch { /* ignore */ }
}

// ------------------------------------------------------------------ background check (alerts while the app is closed)
let bgPlugin = null
// returned inside an object: an async function resolving to the plugin itself would make the browser call its "then"
// (as for any promise-like value), which Capacitor treats as a missing native method
async function bgRef() {
  if (!isNative) return { p: null }
  if (!bgPlugin) { const { registerPlugin } = await import('@capacitor/core'); bgPlugin = registerPlugin('BackgroundCheck') }
  return { p: bgPlugin }
}
/** After signing in: the phone checks the clinic's server about every 15 minutes, also when SkinFair is closed. */
export async function startBackgroundCheck(token) {
  const { p } = await bgRef()
  if (!p || !token || !server) return
  // Android 13 and later show nothing until the person allows notifications: ask once, when the check starts
  try {
    const { LocalNotifications } = await import('@capacitor/local-notifications')
    if ((await LocalNotifications.checkPermissions()).display === 'prompt') await LocalNotifications.requestPermissions()
  } catch { /* older phone or no plugin: notifications are allowed by default */ }
  await p.configure({ server, token, live: instantAlertsOn() }).catch(() => {})
}
/** Instant alerts (Settings -> Phone): a connection kept open while the app is closed, so alerts arrive at once. */
const LIVE_KEY = 'skinfair.instantAlerts'
export const instantAlertsOn = () => { try { return localStorage.getItem(LIVE_KEY) !== 'off' } catch { return true } }
export function setInstantAlerts(on) { try { localStorage.setItem(LIVE_KEY, on ? 'on' : 'off') } catch { /* ignore */ } }
/** The newest alert this app has shown itself (the background check only shows newer ones). */
export async function backgroundSeen(at) {
  const { p } = await bgRef()
  if (p && at) await p.seen({ at }).catch(() => {})
}
export async function stopBackgroundCheck() {
  const { p } = await bgRef()
  if (p) await p.stop().catch(() => {})
}
/** The page of the phone notification that opened the app, once ('' if none). */
export async function takeNotificationLink() {
  const { p } = await bgRef()
  if (!p) return ''
  try { return (await p.takeLink()).link || '' } catch { return '' }
}

export async function nativeShare({ title, text, url, dialogTitle = 'Share report' }) {
  const { Share } = await import('@capacitor/share')
  await Share.share({ title, text, url, dialogTitle })
}

/** Run a callback when the app comes back to the foreground (used for the fingerprint lock). */
export async function onResume(cb) {
  if (!isNative) return () => {}
  const { App } = await import('@capacitor/app')
  const h = await App.addListener('resume', cb)
  return () => h.remove()
}

/* global __PUSH_ENABLED__ */
export const pushBuiltIn = typeof __PUSH_ENABLED__ !== 'undefined' && __PUSH_ENABLED__

/** Phone app: ask for notification permission, register with Firebase and tell the server this phone's token.
 *  `post` sends the token to the server; `open` is called with a notification's data when the user taps it. */
export async function initPush(post, open) {
  if (!isNative || !pushBuiltIn) return false
  const { PushNotifications } = await import('@capacitor/push-notifications')
  const perm = await PushNotifications.checkPermissions()
  const granted = perm.receive === 'granted' || (await PushNotifications.requestPermissions()).receive === 'granted'
  if (!granted) return false
  await PushNotifications.createChannel?.({ id: 'skinfair', name: 'SkinFair', importance: 4 }).catch(() => {})
  await PushNotifications.addListener('registration', ({ value }) => { post(value).catch(() => {}) })
  await PushNotifications.addListener('pushNotificationActionPerformed', ({ notification }) => open?.(notification?.data || {}))
  await PushNotifications.register()
  return true
}