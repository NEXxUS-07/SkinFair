import { useEffect, useRef, useState } from 'react'
import { CloudOff, Loader2 } from 'lucide-react'
import { checksApi, predictApi } from '../utils/api'
import { count, list, onQueueChange, remove } from '../utils/offlineQueue'
import { useToast } from '../context/ToastContext'

/** Shows photos waiting for a connection and sends them for analysis as soon as the device is online again. */
export default function OfflineQueue() {
  const [n, setN] = useState(0)
  const [busy, setBusy] = useState(false)
  const running = useRef(false)
  const toast = useToast()

  const flush = async () => {
    if (running.current || !navigator.onLine) return
    running.current = true
    setBusy(true)
    try {
      for (const item of await list()) {
        const file = new File([item.blob], item.name, { type: item.type })
        try {
          const kind = item.kind || 'predict'
          const r = kind === 'scalp' ? await checksApi.scalp(file)
            : kind === 'wound' ? await checksApi.wound(file, item.meta || {})
              : await predictApi.predict(file, item.meta || {})
          await remove(item.id)
          if (kind === 'predict') toast.success('Saved photo analysed', r?.id ? 'The result is in your history' : undefined)
          else toast.success(kind === 'wound' ? 'Offline wound check saved' : 'Offline scalp check synced',
            kind === 'wound' ? `${r?.wound_name || 'Wound'} is in the healing chart` : 'Checked again by the server AI')
        } catch (e) {
          if (e?.response && e.response.status < 500) await remove(item.id)   // refused for good (e.g. not an image)
          else break                                                          // still offline: try later
        }
      }
    } finally { running.current = false; setBusy(false); count().then(setN).catch(() => {}) }
  }

  useEffect(() => {
    if (typeof indexedDB === 'undefined') return undefined
    count().then((c) => { setN(c); if (c) flush() }).catch(() => {})
    const off = onQueueChange(setN)
    window.addEventListener('online', flush)
    const t = setInterval(() => { count().then((c) => c && flush()).catch(() => {}) }, 30000)
    return () => { off(); window.removeEventListener('online', flush); clearInterval(t) }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  if (!n) return null
  return (
    <div className="fixed bottom-[calc(5.5rem+var(--sab,0px))] left-1/2 z-[70] -translate-x-1/2 lg:bottom-6">
      <button type="button" onClick={flush} className="inline-flex items-center gap-2 rounded-full bg-ink px-4 py-2 text-xs font-bold text-surface shadow-pop">
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CloudOff className="h-4 w-4" />}
        {busy ? 'Sending saved photos…' : `${n} photo${n === 1 ? '' : 's'} waiting for a connection · tap to retry`}
      </button>
    </div>
  )
}
