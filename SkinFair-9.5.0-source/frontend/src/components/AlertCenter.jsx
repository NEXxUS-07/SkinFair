import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { AlertTriangle, BellRing, Check, Info, MessagesSquare, Volume2, VolumeX } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import { dmApi, mediaUrl } from '../utils/api'
import { liveState, useLiveEvent } from '../utils/live'
import { onResume } from '../utils/native'
import { loopTone, playTone, VIBRATION, vibrate } from '../utils/sound'
import { parseTime } from '../utils/clock'

const LOOK = {
  info: { label: 'Notice', Icon: Info, band: 'from-sky-500 to-blue-600', ring: 'ring-sky-400/40', btn: 'bg-blue-600 hover:bg-blue-700' },
  important: { label: 'Important', Icon: BellRing, band: 'from-amber-400 to-orange-600', ring: 'ring-amber-400/50', btn: 'bg-orange-600 hover:bg-orange-700' },
  urgent: { label: 'Urgent', Icon: AlertTriangle, band: 'from-red-500 to-rose-700', ring: 'ring-red-500/60', btn: 'bg-red-600 hover:bg-red-700' },
}

/** Alerts from the care team: shown full screen over the app with an alert tone (urgent ones repeat until
 *  acknowledged), also those that arrived while the app was closed. */
export default function AlertCenter() {
  const { user } = useAuth()
  const nav = useNavigate()
  const [queue, setQueue] = useState([])
  const [muted, setMuted] = useState(false)
  const [busy, setBusy] = useState(false)
  const stop = useRef(null)
  const shown = useRef(null)

  const load = useCallback(() => dmApi.pendingAlerts().then(setQueue).catch(() => {}), [])
  useEffect(() => { if (user) load() }, [user?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { let off = null; let gone = false; onResume(load).then((f) => { if (gone) f(); else off = f }); return () => { gone = true; off?.() } }, [load])
  useLiveEvent(['dm.alert'], (ev) => { if (ev.thread === String(user?.id)) load() })
  useLiveEvent(['live.reconnected'], () => load())   // anything sent while the connection was down
  // safety net: the moment the app comes back to the screen, and every 30 s while the live link is down
  useEffect(() => {
    if (!user) return undefined
    const t = setInterval(() => { if (!document.hidden && liveState() !== 'live') load() }, 30000)
    const vis = () => { if (!document.hidden) load() }
    document.addEventListener('visibilitychange', vis)
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', vis) }
  }, [user?.id, load]) // eslint-disable-line react-hooks/exhaustive-deps

  const cur = queue[0]
  const level = cur?.alert?.level || 'important'
  // the tone: once for a notice, twice for important, repeating for urgent until acknowledged
  useEffect(() => {
    stop.current?.(); stop.current = null
    if (!cur || muted) return undefined
    if (shown.current !== cur.id) { shown.current = cur.id; vibrate(VIBRATION[level]) }
    if (level === 'urgent') stop.current = loopTone('urgent', 2400, 120000)
    else {
      playTone(level)
      if (level === 'important') { const t = setTimeout(() => playTone('important'), 2600); stop.current = () => clearTimeout(t) }
    }
    return () => { stop.current?.(); stop.current = null }
  }, [cur?.id, muted]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!cur) return null
  const look = LOOK[level] || LOOK.important
  const ack = async (open) => {
    setBusy(true)
    stop.current?.()
    try { await dmApi.ack(user.id, cur.id) } catch { /* shown again next time */ }
    setBusy(false)
    setMuted(false)
    setQueue((q) => q.slice(1))
    if (open) nav('/messages')
  }
  return (
    <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm" role="alertdialog" aria-modal="true" aria-labelledby="alert-title">
      <div className={`w-full max-w-md animate-pop overflow-hidden rounded-[28px] bg-surface shadow-pop ring-4 ${look.ring} ${level === 'urgent' ? 'alert-pulse' : ''}`}>
        <div className={`relative bg-gradient-to-br ${look.band} px-6 pb-6 pt-5 text-white`}>
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/20 px-3 py-1 text-xs font-bold uppercase tracking-wider">{look.label} alert</span>
            <button type="button" onClick={() => { setMuted((m) => !m); stop.current?.() }} className="rounded-full bg-white/15 p-2 hover:bg-white/25" aria-label={muted ? 'Sound on' : 'Mute the tone'}>
              {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
            </button>
          </div>
          <span className={`mt-5 flex h-16 w-16 items-center justify-center rounded-3xl bg-white/20 ${level === 'urgent' ? 'animate-pulse' : ''}`}><look.Icon className="h-9 w-9" /></span>
          <h2 id="alert-title" className="mt-4 text-2xl font-extrabold leading-tight">{cur.alert.title}</h2>
          <p className="mt-1 text-sm text-white/85">From {cur.sender?.name || cur.alert.by} · {parseTime(cur.created_at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</p>
        </div>
        <div className="space-y-4 p-6">
          {cur.body && <p className="whitespace-pre-wrap text-[15px] leading-relaxed text-ink">{cur.body}</p>}
          {cur.prediction && (
            <button type="button" onClick={() => { ack(false); nav(`/report/${cur.prediction.id}`) }} className="flex w-full items-center gap-3 rounded-2xl bg-subtle p-2.5 text-left ring-1 ring-line hover:ring-accent">
              <img src={mediaUrl(cur.prediction.image_url)} alt="" className="h-12 w-12 rounded-xl object-cover" />
              <span><span className="block text-[11px] font-bold uppercase tracking-wide text-muted">About your analysis</span><span className="block text-sm font-semibold text-ink">{cur.prediction.class_name}</span></span>
            </button>
          )}
          {level === 'urgent' && <p className="rounded-2xl bg-red-500/10 px-3.5 py-2.5 text-xs font-medium text-red-700 dark:text-red-300">If you feel unwell or this is an emergency, call your local emergency number now.</p>}
          <div className="grid gap-2 sm:grid-cols-2">
            <button type="button" disabled={busy} onClick={() => ack(true)} className="inline-flex h-12 items-center justify-center gap-2 rounded-full bg-subtle text-sm font-bold text-ink ring-1 ring-line hover:bg-line/60"><MessagesSquare className="h-4 w-4" /> Reply</button>
            <button type="button" disabled={busy} onClick={() => ack(false)} className={`inline-flex h-12 items-center justify-center gap-2 rounded-full text-sm font-bold text-white ${look.btn}`}><Check className="h-4 w-4" /> I have seen this</button>
          </div>
          {queue.length > 1 && <p className="text-center text-xs text-muted">{queue.length - 1} more alert{queue.length > 2 ? 's' : ''} after this one</p>}
        </div>
      </div>
    </div>
  )
}
