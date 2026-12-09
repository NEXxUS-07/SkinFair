import { useEffect, useState } from 'react'
import { Loader2, WifiOff } from 'lucide-react'
import { reconnectNow, useConnection } from '../utils/connection'
import { isOfflineNow, onOffline } from '../utils/offlineCache'

/** "You are offline" bar while saved results are being shown. */
export default function OfflineBar() {
  const [off, setOff] = useState(() => isOfflineNow() || (typeof navigator !== 'undefined' && navigator.onLine === false))
  useEffect(() => {
    const on = () => setOff(false)
    const offl = () => setOff(true)
    window.addEventListener('online', on)
    window.addEventListener('offline', offl)
    const un = onOffline(setOff)
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', offl); un() }
  }, [])
  const link = useConnection()
  const [trying, setTrying] = useState(false)
  if (link === 'down' && navigator.onLine !== false) {
    return (
      <div className="no-print flex items-center justify-center gap-2 bg-slate-800 px-4 py-1.5 text-xs font-semibold text-white" role="status">
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
        <span>Reconnecting to your clinic… you stay signed in. Saved results still open.</span>
        <button type="button" disabled={trying} onClick={() => { setTrying(true); reconnectNow().finally(() => setTrying(false)) }} className="ml-1 rounded-full bg-white/15 px-2.5 py-0.5 font-bold hover:bg-white/25">{trying ? 'Trying…' : 'Try now'}</button>
      </div>
    )
  }
  if (!off) return null
  return (
    <div className="no-print flex items-center justify-center gap-2 bg-amber-500 px-4 py-1.5 text-xs font-bold text-white" role="status">
      <WifiOff className="h-3.5 w-3.5" /> You are offline: showing results saved on this device. New photos are analysed when you are back online.
    </div>
  )
}
