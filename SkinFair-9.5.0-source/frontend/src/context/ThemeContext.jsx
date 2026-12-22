import { rememberPref } from '../utils/desktop'
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'

const KEY = 'skinfair_theme'
const CKEY = 'skinfair_color'
export const COLORS = [['green', 'Green', '#157F46'], ['blue', 'Blue', '#2563EB'], ['violet', 'Violet', '#7C3AED'], ['teal', 'Teal', '#0D9488'], ['rose', 'Rose', '#E11D48'], ['orange', 'Orange', '#EA580C'], ['ember', 'Ember', '#FF4F1A'], ['navy', 'Navy', '#2F54D6']]
const SKEY = 'skinfair_style'
export const STYLES = [['ember', 'Ember', 'Light grey, black and orange (the phone app look)'], ['glass', 'Liquid Glass', 'Floating translucent glass over soft colour'],
  ['classic', 'Classic', 'The original SkinFair look']]
// every app starts in the new look (Ember); Liquid Glass and Classic stay one tap away
const DEF_STYLE = 'ember'
const readStyle = () => { try { const v = localStorage.getItem(SKEY); return ['classic', 'glass', 'ember'].includes(v) ? v : DEF_STYLE } catch { return DEF_STYLE } }
const DEF_COLOR = 'navy'   // 9.12: the colour of the new app icon (Ember orange is still in Settings → Appearance)
const readColor = () => {
  try {
    // 9.12: phones that were on the old default (Ember orange) move to Navy once; a later choice is kept
    if (localStorage.getItem(CKEY) === 'ember' && !localStorage.getItem('sf_color_912')) { localStorage.setItem(CKEY, 'navy'); localStorage.setItem('sf_color_912', '1') }
    return localStorage.getItem(CKEY) || DEF_COLOR
  } catch { return DEF_COLOR }
}
const ThemeContext = createContext(null)
const read = () => { try { return localStorage.getItem(KEY) || 'system' } catch { return 'system' } }
const systemDark = () => window.matchMedia?.('(prefers-color-scheme: dark)').matches

export function ThemeProvider({ children }) {
  const [mode, setMode] = useState(read)
  const [color, setColorState] = useState(readColor)
  const [uiStyle, setStyleState] = useState(readStyle)
  useEffect(() => {
    if (uiStyle === 'classic') document.documentElement.removeAttribute('data-style')
    else document.documentElement.setAttribute('data-style', uiStyle)
  }, [uiStyle])
  const setUiStyle = useCallback((v) => { setStyleState(v); try { localStorage.setItem(SKEY, v) } catch { /* ignore */ } rememberPref(SKEY, v) }, [])
  useEffect(() => {
    if (color === 'green') document.documentElement.removeAttribute('data-color')
    else document.documentElement.setAttribute('data-color', color)
  }, [color])
  const setColor = useCallback((c) => { setColorState(c); try { localStorage.setItem(CKEY, c) } catch { /* ignore */ } rememberPref(CKEY, c) }, [])
  const [resolved, setResolved] = useState(() => (read() === 'dark' || (read() === 'system' && systemDark()) ? 'dark' : 'light'))

  useEffect(() => {
    const apply = () => {
      const r = mode === 'system' ? (systemDark() ? 'dark' : 'light') : mode
      document.documentElement.classList.toggle('dark', r === 'dark')
      setResolved(r)
    }
    apply()
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)')
    mq?.addEventListener('change', apply)
    return () => mq?.removeEventListener('change', apply)
  }, [mode])

  const set = useCallback((m) => { setMode(m); try { localStorage.setItem(KEY, m) } catch { /* ignore */ } rememberPref(KEY, m) }, [])
  // desktop app: keep the window background in the same theme (no white flash when starting in dark mode)
  useEffect(() => { window.skinfairDesktop?.setTheme?.(mode) }, [mode])
  // desktop app: keep a copy of the current look in the app's settings (restored after a restart)
  useEffect(() => { rememberPref(CKEY, color); rememberPref(SKEY, uiStyle); try { rememberPref('skinfair_look_v', localStorage.getItem('skinfair_look_v')) } catch { /* ignore */ } }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { rememberPref(KEY, mode) }, [mode])
  const toggle = useCallback(() => set(resolved === 'dark' ? 'light' : 'dark'), [resolved, set])
  const value = useMemo(() => ({ mode, resolved, setMode: set, toggle, color, setColor, uiStyle, setUiStyle }), [mode, resolved, set, toggle, color, setColor, uiStyle, setUiStyle])
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
}

export const useTheme = () => useContext(ThemeContext)
