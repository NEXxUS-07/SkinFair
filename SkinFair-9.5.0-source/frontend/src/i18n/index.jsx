import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import hi from './hi'

/** Languages: English (source text) and Hindi. t('English text') returns the translation or the English text. */
export const LANGUAGES = [['en', 'English'], ['hi', 'हिन्दी']]
const DICTS = { en: {}, hi }
const KEY = 'skinfair_lang'
const initial = () => {
  try {
    const saved = localStorage.getItem(KEY)
    if (saved && DICTS[saved]) return saved
  } catch { /* private mode */ }
  return (navigator.language || '').toLowerCase().startsWith('hi') ? 'hi' : 'en'
}

const I18nContext = createContext({ lang: 'en', setLang: () => {}, t: (s) => s })

export function I18nProvider({ children }) {
  const [lang, setLangState] = useState(initial)
  useEffect(() => { document.documentElement.lang = lang }, [lang])
  const setLang = useCallback((l) => { setLangState(l); try { localStorage.setItem(KEY, l) } catch { /* ignore */ } }, [])
  const t = useCallback((s, vars) => {
    if (typeof s !== 'string') return s
    let out = DICTS[lang][s] ?? s
    if (vars) out = out.replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? `{${k}}`)
    return out
  }, [lang])
  const value = useMemo(() => ({ lang, setLang, t }), [lang, setLang, t])
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>
}

export const useI18n = () => useContext(I18nContext)
export const useT = () => useContext(I18nContext).t
