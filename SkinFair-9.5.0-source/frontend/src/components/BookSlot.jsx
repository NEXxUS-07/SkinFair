import { useEffect, useMemo, useState } from 'react'
import { CalendarCheck, Loader2 } from 'lucide-react'
import { Button, Modal } from './ui'
import { useToast } from '../context/ToastContext'
import { appointmentApi, errorMessage } from '../utils/api'
import { MODES } from './CheckupPanel'
import { parseTime } from '../utils/clock'

/** 9.11: patients book a check-up directly in a doctor's free time slot (booked at once, the doctor is told). */
export default function BookSlot({ open, onClose, predictionId, onBooked }) {
  const toast = useToast()
  const [doctors, setDoctors] = useState(null)
  const [doctor, setDoctor] = useState('')
  const [data, setData] = useState(null)
  const [pick, setPick] = useState('')
  const [mode, setMode] = useState('in_person')
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (open && !doctors) appointmentApi.doctors().then((d) => { setDoctors(d); if (d[0]) setDoctor(d[0].id) }).catch(() => setDoctors([])) }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setData(null); setPick(''); if (open && doctor) appointmentApi.slots(doctor).then(setData).catch(() => setData({ slots: [] })) }, [doctor, open])
  const days = useMemo(() => {
    const g = new Map()
    for (const s of data?.slots || []) {
      const d = new Date(s)
      const k = d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })
      if (!g.has(k)) g.set(k, [])
      g.get(k).push(s)
    }
    return [...g.entries()]
  }, [data])
  const book = async () => {
    setBusy(true)
    try {
      const a = await appointmentApi.bookSlot({ doctor_id: doctor, at: pick, mode, prediction_id: predictionId || undefined, reason: reason || undefined })
      toast.success('Check-up booked', `${a.doctor?.name}, ${parseTime(a.scheduled_at).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`)
      onBooked?.(a); onClose()
    } catch (e) { toast.error('Not booked', errorMessage(e)); if (doctor) appointmentApi.slots(doctor).then(setData).catch(() => {}) } finally { setBusy(false) }
  }
  const field = 'w-full rounded-xl border border-line bg-surface px-3 py-2 text-sm text-ink outline-none focus:border-brand-600'
  return (
    <Modal open={open} onClose={onClose} title="Book a check-up">
      <div className="space-y-4" data-testid="book-slot">
        <label className="block text-xs font-semibold text-muted">Doctor
          <select className={`${field} mt-1`} value={doctor} onChange={(e) => setDoctor(e.target.value)}>
            {(doctors || []).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </label>
        <div className="flex flex-wrap gap-2">
          {Object.entries(MODES).map(([k, v]) => (
            <button key={k} type="button" onClick={() => setMode(k)} className={`rounded-full px-3 py-1.5 text-xs font-bold ring-1 ${mode === k ? 'bg-brand-600 text-white ring-brand-600' : 'bg-subtle text-ink ring-line'}`}>{v}</button>
          ))}
        </div>
        <div className="max-h-72 space-y-3 overflow-y-auto pr-1">
          {!data && <p className="flex items-center gap-2 text-sm text-muted"><Loader2 className="h-4 w-4 animate-spin" /> Finding free times…</p>}
          {data && !days.length && <p className="text-sm text-muted">No free times in the next week. Send a request instead, or message the clinic.</p>}
          {days.map(([day, list]) => (
            <div key={day}>
              <p className="mb-1.5 text-xs font-bold text-muted">{day}</p>
              <div className="flex flex-wrap gap-1.5">
                {list.map((s) => (
                  <button key={s} type="button" data-testid="slot" onClick={() => setPick(s)}
                    className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold ring-1 transition ${pick === s ? 'bg-emerald-600 text-white ring-emerald-600' : 'bg-subtle text-ink ring-line hover:ring-brand-600'}`}>
                    {new Date(s).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
        <textarea className={field} rows={2} maxLength={1000} placeholder="Reason (optional)" value={reason} onChange={(e) => setReason(e.target.value)} />
        <Button onClick={book} disabled={!pick || busy} className="w-full">{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CalendarCheck className="h-4 w-4" />} Book this time</Button>
      </div>
    </Modal>
  )
}
