/**
 * Offline history: the answers to "read" requests for results (history lists, reports, reviews, dashboard, the
 * user's own profile) are kept on this device, so past results can be read without a connection. Only JSON is kept
 * (no photos), in sessionStorage, at most ~150 entries; it is cleared on sign-out.
 */
const PREFIX = 'skinfair_off:'
const INDEX = 'skinfair_off_index'
// Remove legacy persistent copies on upgrade.
try { Object.keys(localStorage).filter(k => k.startsWith(PREFIX) || k === INDEX).forEach(k => localStorage.removeItem(k)) } catch { /* blocked */ }
const MAX = 150
const CACHEABLE = [/^\/history(\?|$)/, /^\/history\/[0-9a-f-]{36}(\/(review|annotations|abcde))?(\?|$)/, /^\/dashboard\/(stats|today)/, /^\/auth\/me$/,
  /^\/history\/timeline/, /^\/history\/patients/, /^\/appointments(\?|$)/, /^\/cases\/inbox/]
let offlineNow = false
const listeners = new Set()

const keyOf = (cfg) => {
  const url = (cfg.url || '').replace(/^https?:\/\/[^/]+/, '').replace(/^\/api/, '')
  const qs = cfg.params ? `?${new URLSearchParams(Object.entries(cfg.params).filter(([, v]) => v != null && v !== '')).toString()}` : ''
  return url + qs
}
export const cacheable = (cfg) => (cfg?.method || 'get').toLowerCase() === 'get' && cfg.responseType !== 'blob' && CACHEABLE.some((r) => r.test(keyOf(cfg)))

export function remember(cfg, data) {
  try {
    const k = keyOf(cfg)
    sessionStorage.setItem(PREFIX + k, JSON.stringify({ at: Date.now(), data }))
    const idx = JSON.parse(sessionStorage.getItem(INDEX) || '[]').filter((x) => x !== k)
    idx.push(k)
    while (idx.length > MAX) sessionStorage.removeItem(PREFIX + idx.shift())
    sessionStorage.setItem(INDEX, JSON.stringify(idx))
  } catch { /* storage full or blocked: offline copy is a bonus */ }
}
export function recall(cfg) {
  try { const v = JSON.parse(sessionStorage.getItem(PREFIX + keyOf(cfg)) || 'null'); return v } catch { return null }
}
export function forgetAll() {
  try { JSON.parse(sessionStorage.getItem(INDEX) || '[]').forEach((k) => sessionStorage.removeItem(PREFIX + k)); sessionStorage.removeItem(INDEX) } catch { /* ignore */ }
}
export function setOffline(v) { if (v !== offlineNow) { offlineNow = v; listeners.forEach((f) => f(v)) } }
export const isOfflineNow = () => offlineNow
export function onOffline(f) { listeners.add(f); return () => listeners.delete(f) }
