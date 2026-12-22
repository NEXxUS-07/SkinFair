/** 9.11 over-the-air updates for the phone app (self-hosted, no cloud): the clinic's server offers its own web
 *  layer (the same build as its desktop app). Rules:
 *  - only a NEWER build is taken (version, then build time), never an older server's
 *  - it is downloaded in the background (SHA-256 checked against what the server says) and switched to only at the
 *    next start of the app, before anything is on screen, so nothing reloads in the middle of a task
 *  - the new layer must report itself working after it has drawn its first screen, within 15 s; otherwise the
 *    updater goes back to the previous one, and that build is never tried again
 *  9.12: the update comes file by file: files the phone already has are reused, so only changed files download.
 *  Native code (plugins, permissions) still needs a new APK: a build that needs a newer APK is skipped. */
import { isNative } from './native'

/* global __WEB_BUILD__ */
export const WEB_BUILD = typeof __WEB_BUILD__ !== 'undefined' ? __WEB_BUILD__ : 'dev'
const PENDING = 'sf_ota_pending'   // {id, build} downloaded, to switch to at the next start
const FAILED = 'sf_ota_failed'     // builds that did not start
const ls = {
  get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d } catch { return d } },
  set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)) } catch { /* private mode */ } },
  del: (k) => { try { localStorage.removeItem(k) } catch { /* ignore */ } },
}

/** "9.11.0-mxz58kf0" -> [9, 11, 0, time]; anything else -> null */
export function parseBuild(b) {
  const m = /^(\d+)\.(\d+)\.(\d+)-([0-9a-z]+)$/.exec(String(b || ''))
  return m ? [+m[1], +m[2], +m[3], parseInt(m[4], 36)] : null
}
export function isNewer(server, mine) {
  const a = parseBuild(server), b = parseBuild(mine)
  if (!a) return false
  if (!b) return true
  for (let i = 0; i < 4; i++) if (a[i] !== b[i]) return a[i] > b[i]
  return false
}
/** What to do with what the server offers: 'none' | 'old-native' | 'failed-before' | 'download' */
export function decide(info, { mine = WEB_BUILD, nativeBuild = 0, failed = [] } = {}) {
  if (!info?.build || !isNewer(info.build, mine)) return 'none'
  if (failed.includes(info.build)) return 'failed-before'
  if (Number(nativeBuild || 0) < Number(info.min_native || 0)) return 'old-native'
  return 'download'
}

let plugin
const updater = async () => (plugin ??= (await import('@capgo/capacitor-updater')).CapacitorUpdater)

/** Called first thing at start (before the app is drawn): switch to a downloaded update, and note one that failed. */
export async function otaBoot() {
  if (!isNative) return
  const p = ls.get(PENDING, null)
  if (!p) return
  try {
    const U = await updater()
    const cur = await U.current()
    if (cur?.bundle?.id === p.id || cur?.bundle?.version === p.build || WEB_BUILD === p.build) { ls.del(PENDING); return }
    if (p.tried) {                 // we switched last time and are back on the old layer: it did not start
      ls.set(FAILED, [...ls.get(FAILED, []), p.build].slice(-10)); ls.del(PENDING)
      U.delete({ id: p.id }).catch(() => {})
      return
    }
    ls.set(PENDING, { ...p, tried: true })
    await U.set({ id: p.id })      // reloads into the new layer now, at start-up
  } catch { ls.del(PENDING) }
}

/** Called once the first screen has been drawn: this layer works. */
export async function otaReady() {
  if (!isNative) return
  try { await (await updater()).notifyAppReady() } catch { /* plugin missing in an old APK */ }
  const p = ls.get(PENDING, null)
  if (p && p.build === WEB_BUILD) ls.del(PENDING)
}

/** The server's file list as the updater wants it (absolute download addresses, from the address this phone uses). */
export function toManifest(files, base) {
  return files.filter((f) => f.file_name && /^[0-9a-f]{64}$/i.test(f.file_hash || '') && f.path?.startsWith('/api/app/web-file/'))
    .map((f) => ({ file_name: f.file_name, file_hash: f.file_hash, download_url: `${base}${f.path}` }))
}

let checked = false
/** Check once per start, after sign-in. Returns the decision, 'downloaded' or 'error'. */
export async function checkOta(api, notify) {
  if (!isNative || checked) return 'none'
  checked = true
  try {
    const info = (await api.get('/app/web-update', { timeout: 15000 })).data
    if (info?.preparing) return 'none'               // the server is still packing it: next start
    const { App } = await import('@capacitor/app')
    const what = decide(info, { nativeBuild: (await App.getInfo()).build, failed: ls.get(FAILED, []) })
    if (what !== 'download') return what
    if (ls.get(PENDING, null)?.build === info.build) return 'downloaded'
    const U = await updater()
    const { apiBase } = await import('./api')
    const url = `${apiBase()}/api/app/web-bundle.zip?b=${encodeURIComponent(info.build)}`
    let bundle
    // 9.12: file by file first (only changed files are downloaded); the whole zip if the server or plugin can't
    try {
      const m = (await api.get('/app/web-manifest', { timeout: 20000 })).data
      if (m?.build !== info.build || !m.manifest?.length) throw new Error('no manifest')
      bundle = await U.download({ url, version: info.build, manifest: toManifest(m.manifest, apiBase()) })
    } catch {
      bundle = await U.download({ url, version: info.build, checksum: info.sha256 })
    }
    ls.set(PENDING, { id: bundle.id, build: info.build })
    notify?.(info)
    return 'downloaded'
  } catch {
    return 'error'
  }
}
