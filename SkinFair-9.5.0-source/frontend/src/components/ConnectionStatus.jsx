import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Cpu } from 'lucide-react'
import { useConnection } from '../utils/connection'
import { isOfflineNow, onOffline } from '../utils/offlineCache'
import { deviceAvailable } from '../utils/deviceChecks'

/** 9.11: a small status light in the top bar. Green = connected to the clinic, red = offline. When offline and the
 *  phone has the on-device models, an "Offline analysis" button opens New analysis (it runs on the phone). */
export default function ConnectionStatus() {
  const link = useConnection()
  const [net, setNet] = useState(() => typeof navigator === 'undefined' || navigator.onLine !== false)
  const [cached, setCached] = useState(isOfflineNow)
  const [device, setDevice] = useState(false)
  useEffect(() => {
    const on = () => setNet(true)
    const off = () => setNet(false)
    window.addEventListener('online', on)
    window.addEventListener('offline', off)
    const un = onOffline(setCached)
    deviceAvailable().then(setDevice)
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); un() }
  }, [])
  const online = net && link !== 'down' && !cached
  return (
    <div className="flex flex-none items-center gap-1.5" data-testid="conn-status">
      <span role="status" title={online ? 'Online: connected to your clinic' : 'Offline: no connection to your clinic'}
        className={`inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-[11px] max-sm:w-9 max-sm:justify-center max-sm:px-0 font-bold ${online ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400' : 'bg-red-500/15 text-red-700 dark:text-red-400'}`}>
        <span className="relative flex h-2.5 w-2.5">
          {online && <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-60" />}
          <span className={`relative inline-flex h-2.5 w-2.5 rounded-full ${online ? 'bg-emerald-500' : 'bg-red-500'}`} />
        </span>
        <span className="hidden sm:inline">{online ? 'Online' : 'Offline'}</span>
      </span>
      {!online && device && (
        <Link to="/predict" data-testid="offline-analysis" title="Analyse on this phone without a connection"
          className="inline-flex h-9 items-center gap-1 rounded-full bg-amber-500/15 px-2.5 text-[11px] font-bold text-amber-500">
          <Cpu className="h-3.5 w-3.5" /> <span className="hidden sm:inline">Offline analysis</span>
        </Link>
      )}
    </div>
  )
}
