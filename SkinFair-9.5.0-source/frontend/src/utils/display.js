// Zoom and text weight for this device (Settings → Appearance; desktop also Ctrl + / Ctrl − / Ctrl 0).
// Desktop app: real page zoom (the whole window scales). Phone app: the phone's text zoom (all text scales, the
// layout reflows to fit the screen). Browser: the base text size, and with it most sizes and gaps.
import { Capacitor, registerPlugin } from '@capacitor/core'
import { desktop, rememberPref } from './desktop'

const android = Capacitor.getPlatform() === 'android'
let nativeDisplay = null
const ZKEY = 'skinfair_zoom'
const WKEY = 'skinfair_weight'
export const ZOOM_MIN = 0.8
export const ZOOM_MAX = 1.5
export const ZOOM_STEP = 0.1
export const WEIGHTS = [['regular', 'Regular', 'Lighter text'], ['bold', 'Bold', 'Clear, bolder text (recommended)'], ['bolder', 'Extra bold', 'The boldest, easiest to read']]

const read = (k) => { try { return localStorage.getItem(k) ?? desktop?.uiPrefs?.[k] ?? null } catch { return desktop?.uiPrefs?.[k] ?? null } }
const clamp = (z) => Math.round(Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Number(z) || 1)) * 100) / 100
const subs = new Set()

export const getZoom = () => clamp(read(ZKEY) ?? 1)
export const getWeight = () => { const w = read(WKEY); return WEIGHTS.some(([v]) => v === w) ? w : 'bold' }

// the admin panel keeps one fixed size: no page zoom, text zoom or pinch-zoom while it is open
let held = false
const VIEWPORT = 'width=device-width, initial-scale=1.0, viewport-fit=cover'
export function holdFixedSize(on) {
  held = on
  const meta = document.querySelector('meta[name=viewport]')
  if (meta) meta.setAttribute('content', on ? `${VIEWPORT}, maximum-scale=1.0, user-scalable=no` : VIEWPORT)
  document.documentElement.classList.toggle('fixed-size', on)
  apply()
}

function apply() {
  const z = held ? 1 : getZoom()
  const root = document.documentElement
  if (desktop?.setZoom) { desktop.setZoom(z); root.style.fontSize = '' }
  else if (android) {
    try { nativeDisplay = nativeDisplay || registerPlugin('Display'); nativeDisplay.setTextZoom({ percent: Math.round(z * 100) }).catch(() => {}) } catch { /* older app */ }
  } else root.style.fontSize = z === 1 ? '' : `${(106.25 * z).toFixed(2)}%`
  root.setAttribute('data-weight', getWeight())
}

function save(k, v) {
  try { localStorage.setItem(k, String(v)) } catch { /* private mode */ }
  rememberPref(k, v)
  apply()
  subs.forEach((f) => f())
}
export const setZoom = (z) => save(ZKEY, clamp(z))
export const zoomBy = (d) => setZoom(d === 0 ? 1 : getZoom() + d * ZOOM_STEP)
export const setWeight = (w) => save(WKEY, w)
export const onDisplayChange = (f) => { subs.add(f); return () => subs.delete(f) }

/** Called once at start-up, before the app is drawn. */
export function initDisplay() {
  apply()
  desktop?.onZoomStep?.((d) => zoomBy(d))
}
