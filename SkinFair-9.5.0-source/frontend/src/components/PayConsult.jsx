import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { BadgeCheck, CreditCard, Loader2 } from 'lucide-react'
import { useToast } from '../context/ToastContext'
import { errorMessage, money, payApi } from '../utils/api'
import { startPayment } from '../pages/Plans'

let cfgPromise = null
/** 10.0: "Pay ₹499" on a booked consultation (when payments are on), or "Paid". */
export default function PayConsult({ appointmentId }) {
  const nav = useNavigate()
  const toast = useToast()
  const [cfg, setCfg] = useState(null)
  const [paid, setPaid] = useState(false)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    cfgPromise = cfgPromise || payApi.config().catch(() => null)
    cfgPromise.then((c) => { setCfg(c); if (c?.enabled) payApi.mine({ ref: appointmentId }).then((l) => setPaid(l.some((o) => o.status === 'paid'))).catch(() => {}) })
  }, [appointmentId])
  if (!cfg?.enabled || !cfg.consult_fee_minor) return null
  if (paid) return <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/12 px-3 py-1.5 text-xs font-bold text-emerald-700 dark:text-emerald-300"><BadgeCheck className="h-3.5 w-3.5" /> Paid</span>
  const pay = async () => { setBusy(true); try { await startPayment(nav, 'consult', appointmentId) } catch (e) { toast.error('Payment could not start', errorMessage(e)) } finally { setBusy(false) } }
  return (
    <button type="button" onClick={pay} disabled={busy} data-testid="pay-consult" className="press inline-flex items-center gap-1.5 rounded-full bg-brand-600 px-3 py-1.5 text-xs font-bold text-white">
      {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CreditCard className="h-3.5 w-3.5" />} Pay {money(cfg.consult_fee_minor, cfg.currency)}
    </button>
  )
}
