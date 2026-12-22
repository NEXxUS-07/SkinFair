/**
 * Offline history: the answers to "read" requests for results (history lists, reports, reviews, dashboard, the
 * user's own profile) are kept on this device, so past results can be read without a connection. Only JSON is kept
 * (no photos), in localStorage, at most ~150 entries; it is cleared on sign-out.
 */
const PREFIX = 'skinfair_off:'
const INDEX = 'skinfair_off_index'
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
    localStorage.setItem(PREFIX + k, JSON.stringify({ at: Date.now(), data }))
    const idx = JSON.parse(localStorage.getItem(INDEX) || '[]').filter((x) => x !== k)
    idx.push(k)
    while (idx.length > MAX) localStorage.removeItem(PREFIX + idx.shift())
    localStorage.setItem(INDEX, JSON.stringify(idx))
  } catch { /* storage full or blocked: offline copy is a bonus */ }
}
export function recall(cfg) {
  try { const v = JSON.parse(localStorage.getItem(PREFIX + keyOf(cfg)) || 'null'); return v } catch { return null }
}
export function forgetAll() {
  try { JSON.parse(localStorage.getItem(INDEX) || '[]').forEach((k) => localStorage.removeItem(PREFIX + k)); localStorage.removeItem(INDEX) } catch { /* ignore */ }
}
/** 9.11: the offline copy belongs to one account. When someone else signs in on this phone it is wiped first, so
 * they never see the last person's saved results (also when the old session expired without signing out). */
export function ownedBy(userId) {
  try {
    const OWNER = 'skinfair_off_owner'
    if (!userId) return
    const was = localStorage.getItem(OWNER)
    if (was && was !== String(userId)) forgetAll()
    localStorage.setItem(OWNER, String(userId))
  } catch { /* ignore */ }
}
export function setOffline(v) { if (v !== offlineNow) { offlineNow = v; listeners.forEach((f) => f(v)) } }
export const isOfflineNow = () => offlineNow
export function onOffline(f) { listeners.add(f); return () => listeners.delete(f) }
