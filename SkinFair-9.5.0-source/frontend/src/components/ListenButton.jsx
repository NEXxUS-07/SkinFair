import { useEffect, useState } from 'react'
import { Square, Volume2 } from 'lucide-react'

const LANGS = [['en-US', 'English'], ['hi-IN', 'हिन्दी'], ['es-ES', 'Español'], ['fr-FR', 'Français']]

/** Reads text aloud with the browser's built-in speech synthesis (no server, works offline). */
export default function ListenButton({ text, className = '' }) {
  const [speaking, setSpeaking] = useState(false)
  const [lang, setLang] = useState('en-US')
  const supported = typeof window !== 'undefined' && 'speechSynthesis' in window
  useEffect(() => () => supported && window.speechSynthesis.cancel(), [supported])
  if (!supported) return null
  const toggle = () => {
    if (speaking) { window.speechSynthesis.cancel(); setSpeaking(false); return }
    const u = new SpeechSynthesisUtterance(text)
    u.lang = lang
    u.rate = 0.95
    const v = window.speechSynthesis.getVoices().find((x) => x.lang?.startsWith(lang.slice(0, 2)))
    if (v) u.voice = v
    u.onend = () => setSpeaking(false)
    u.onerror = () => setSpeaking(false)
    window.speechSynthesis.cancel()
    window.speechSynthesis.speak(u)
    setSpeaking(true)
  }
  return (
    <span className={`inline-flex items-center overflow-hidden rounded-lg ring-1 ring-inset ring-line ${className}`}>
      <button onClick={toggle} className="inline-flex items-center gap-1.5 bg-surface px-3 py-1.5 text-xs font-medium text-ink2 hover:bg-subtle" aria-label={speaking ? 'Stop reading' : 'Read result aloud'}>
        {speaking ? <Square className="h-3.5 w-3.5 fill-current" /> : <Volume2 className="h-3.5 w-3.5" />} {speaking ? 'Stop' : 'Listen'}
      </button>
      <select value={lang} onChange={(e) => setLang(e.target.value)} className="border-0 border-l border-line bg-surface py-1.5 pl-2 pr-6 text-xs text-muted focus:ring-0" aria-label="Voice language">
        {LANGS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
    </span>
  )
}
