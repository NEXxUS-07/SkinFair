import { isNative, nativeNotify } from './native'

// The desktop app (Electron) exposes window.skinfairDesktop; in a browser these fall back to web APIs.
export const desktop = typeof window !== 'undefined' ? window.skinfairDesktop : undefined
export const isDesktop = !!desktop?.getSettings

export const isFullScreen = () => !!document.fullscreenElement

export async function toggleFullScreen() {
  if (isDesktop) return desktop.toggleFullScreen()
  try {
    if (document.fullscreenElement) await document.exitFullscreen()
    else await document.documentElement.requestFullscreen()
  } catch { /* not allowed (e.g. iOS Safari) */ }
  return !!document.fullscreenElement
}

/** Native notification when the app is not in front (desktop: OS notification; web: Notification API if allowed). */
export function notify(title, body) {
  if (typeof document !== 'undefined' && document.hasFocus() && !document.hidden) return
  if (isNative) { nativeNotify(title, body).catch(() => {}); return }
  if (isDesktop) { desktop.notify(title, body); return }
  try {
    if ('Notification' in window && Notification.permission === 'granted') new Notification(title, { body, icon: '/icons/icon-192.png' })
  } catch { /* unsupported */ }
}

export function askNotificationPermission() {
  try { if (!isDesktop && 'Notification' in window && Notification.permission === 'default') Notification.requestPermission() } catch { /* ignore */ }
}

/** Desktop app: also keep a UI choice (theme, colour, style, open tab) in the app's own settings, so it is never lost. */
export function rememberPref(key, value) {
  try { desktop?.savePrefs?.({ [key]: value == null ? null : String(value) }) } catch { /* not the desktop app */ }
}
