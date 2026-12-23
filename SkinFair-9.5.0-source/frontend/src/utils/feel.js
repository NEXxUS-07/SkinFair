// 10.0 haptics and sound: small vibrations and soft tones on taps, success and errors.
// Phone app: the Capacitor Haptics plugin when this APK has it (an older APK updated over the air simply skips it),
// else navigator.vibrate. Sound: tiny tones made with Web Audio (no sound files). Both can be turned off in Settings.
import { Capacitor } from '@capacitor/core'

const get = (k, d) => { try { const v = localStorage.getItem(k); return v === null ? d : v === '1' } catch { return d } }
export const feelPrefs = () => ({ haptics: get('sf_haptics', true), sound: get('sf_sound', false) })
export const setFeelPref = (k, on) => { try { localStorage.setItem(k === 'sound' ? 'sf_sound' : 'sf_haptics', on ? '1' : '0') } catch { /* private mode */ } }

const reduce = () => { try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches } catch { return false } }
let H = null
const native = () => Capacitor.isNativePlatform?.() && Capacitor.isPluginAvailable?.('Haptics')

/** kind: light | medium | heavy | success | warning | error | select */
export async function haptic(kind = 'light') {
  if (!feelPrefs().haptics || reduce()) return
  try {
    if (native()) {
      H = H || (await import('@capacitor/haptics'))
      if (kind === 'select') return H.Haptics.selectionChanged()
      if (['success', 'warning', 'error'].includes(kind)) return H.Haptics.notification({ type: { success: 'SUCCESS', warning: 'WARNING', error: 'ERROR' }[kind] })
      return H.Haptics.impact({ style: { light: 'LIGHT', medium: 'MEDIUM', heavy: 'HEAVY' }[kind] || 'LIGHT' })
    }
    navigator.vibrate?.({ light: 8, select: 5, medium: 14, heavy: 22, success: [10, 40, 16], warning: [18, 60, 18], error: [24, 50, 24, 50, 24] }[kind] || 8)
  } catch { /* no vibration motor or blocked */ }
}

let ctx = null
const TONES = { tap: [[880, 0.035]], success: [[660, 0.07], [990, 0.11]], error: [[300, 0.09], [220, 0.13]], done: [[523, 0.06], [659, 0.06], [784, 0.12]] }
/** A short soft tone: tap | success | error | done. */
export function sound(kind = 'tap') {
  if (!feelPrefs().sound) return
  try {
    ctx = ctx || new (window.AudioContext || window.webkitAudioContext)()
    let t = ctx.currentTime
    for (const [f, d] of TONES[kind] || TONES.tap) {
      const o = ctx.createOscillator(); const g = ctx.createGain()
      o.type = 'sine'; o.frequency.value = f
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.06, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + d)
      o.connect(g).connect(ctx.destination); o.start(t); o.stop(t + d + 0.02)
      t += d * 0.9
    }
  } catch { /* audio not allowed yet */ }
}

/** Both at once, for the main moments. */
export const feel = {
  tap: () => { haptic('light') },
  success: () => { haptic('success'); sound('success') },
  error: () => { haptic('error'); sound('error') },
  done: () => { haptic('medium'); sound('done') },
}

/** Every button and link gets a light tick when pressed (one listener for the whole app). */
export function installTapFeedback() {
  if (typeof document === 'undefined' || window.__sfTap) return
  window.__sfTap = true
  document.addEventListener('pointerdown', (e) => {
    const el = e.target.closest?.('button, a[href], [role="button"], [role="tab"], [role="switch"], input[type="checkbox"], input[type="radio"]')
    if (!el || el.disabled || el.getAttribute('aria-disabled') === 'true') return
    haptic(el.getAttribute('role') === 'tab' || el.type === 'checkbox' || el.type === 'radio' ? 'select' : 'light')
    if (el.tagName === 'BUTTON') sound('tap')
  }, { passive: true, capture: true })
}
