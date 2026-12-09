// A page crashed: tell the server, which alerts the admins (the same crash at most once per 10 minutes).
// Never throws, never blocks the page; nothing is sent when nobody is signed in (the server answers 401).
import api from './api'

const sent = new Set()

export function reportCrash(error, info) {
  try {
    const message = String(error?.message || error || 'Unknown error').slice(0, 300)
    const path = window.location?.pathname || ''
    const key = `${message}|${path}`
    if (sent.has(key)) return
    sent.add(key)
    const native = !!window.Capacitor?.isNativePlatform?.()
    const platform = native ? 'android app' : window.skinfairDesktop ? 'desktop app' : 'browser'
    const stack = `${error?.stack || ''}\n${info?.componentStack || ''}`.slice(0, 2000)
    api.post('/me/crash', { message, path, platform, stack }).catch(() => {})
  } catch { /* reporting must never break the page */ }
}
