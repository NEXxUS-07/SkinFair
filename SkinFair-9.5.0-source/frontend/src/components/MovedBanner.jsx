import { useEffect, useState } from 'react'
import { Cloud, X } from 'lucide-react'
import { Button } from './ui'
import { setServer } from '../utils/native'

/** Phone app: the clinic moved to a cloud server. One tap switches; the person signs in there. */
export default function MovedBanner() {
  const [url, setUrl] = useState('')
  useEffect(() => {
    const f = (e) => setUrl(e.detail)
    window.addEventListener('skinfair:moved', f)
    return () => window.removeEventListener('skinfair:moved', f)
  }, [])
  if (!url) return null
  const go = async () => { await setServer(url, ''); window.location.assign('/login') }
  return (
    <div role="alert" className="fixed inset-x-3 top-[calc(env(safe-area-inset-top)+12px)] z-[90] mx-auto max-w-md animate-pop rounded-3xl bg-surface p-4 shadow-pop ring-1 ring-brand-500/40">
      <button onClick={() => setUrl('')} aria-label="Later" className="absolute right-3 top-3 rounded-full p-1 text-muted hover:bg-subtle"><X className="h-4 w-4" /></button>
      <p className="flex items-center gap-2 pr-6 text-sm font-bold text-ink"><Cloud className="h-5 w-5 text-accent" /> Your clinic moved to a cloud server</p>
      <p className="mt-1 text-xs text-muted">It works from anywhere, even when the clinic computer is off. Sign in there with your usual account.</p>
      <p className="mt-1 truncate text-xs font-semibold text-ink2">{url}</p>
      <div className="mt-3 flex justify-end gap-2"><Button variant="ghost" size="sm" onClick={() => setUrl('')}>Later</Button><Button size="sm" onClick={go}>Switch now</Button></div>
    </div>
  )
}
