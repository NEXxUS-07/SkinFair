import { useEffect, useState } from 'react'
import { CalendarCheck, CalendarPlus, Download } from 'lucide-react'
import { appointmentApi, download, errorMessage } from '../utils/api'
import { useLiveEvent } from '../utils/live'
import BookSlot from './BookSlot'
import { parseTime } from '../utils/clock'

export const MODES = { in_person: 'In person', video: 'Video call', phone: 'Phone call' }
export const STATUS = {
  requested: ['Waiting for a doctor', 'bg-amber-50 text-amber-700'],
  scheduled: ['Booked', 'bg-emerald-50 text-emerald-700'],
  done: ['Done', 'bg-slate-100 text-slate-600'],
  declined: ['Declined', 'bg-red-50 text-red-700'],
  cancelled: ['Cancelled', 'bg-slate-100 text-slate-500'],
}
export const when = (d) => new Date(d).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })

export const saveCalendar = async (a) => download(await appointmentApi.calendar(a.id), 'skin-check-up.ics')

/** On the report: the patient asks a doctor for a check-up about this result, and sees the bookings for it. */
export default function CheckupPanel({ r, user }) {
  const isOwner = r.owner_id && String(r.owner_id) === String(user?.id)
  const [items, setItems] = useState([])
  const [doctors, setDoctors] = useState([])
  const [open, setOpen] = useState(false)
  const [form, setForm] = useState({ doctor_id: '', reason: '', preferred: '', mode: 'in_person' })
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const [slot, setSlot] = useState(false)

  const load = () => appointmentApi.list().then((all) => setItems(all.filter((a) => a.case?.id === r.id))).catch(() => {})
  useEffect(() => { load() }, [r.id]) // eslint-disable-line react-hooks/exhaustive-deps
  useLiveEvent(['appointment.'], () => load())
  useEffect(() => { if (open && !doctors.length) appointmentApi.doctors().then(setDoctors).catch(() => {}) }, [open]) // eslint-disable-line react-hooks/exhaustive-deps

  const submit = async (e) => {
    e.preventDefault()
    setBusy(true); setMsg('')
    try {
      await appointmentApi.request({ prediction_id: r.id, doctor_id: form.doctor_id || null, reason: form.reason || null,
        preferred: form.preferred || null, mode: form.mode })
      setOpen(false); setForm({ doctor_id: '', reason: '', preferred: '', mode: 'in_person' })
      setMsg('Request sent. You will get a message when a doctor books it.')
      load()
    } catch (e2) { setMsg(errorMessage(e2)) } finally { setBusy(false) }
  }

  const active = items.filter((a) => ['requested', 'scheduled'].includes(a.status))
  if (!isOwner && !items.length) return null
  const field = 'w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-brand-600 focus:ring-2 focus:ring-brand-600/20'
  return (
    <section className="no-print mx-auto mt-6 max-w-[210mm] rounded-2xl bg-white p-5 shadow-xl" aria-label="Check-up with a doctor">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-full bg-emerald-50 text-brand-600"><CalendarCheck className="h-5 w-5" /></span>
          <div>
            <h2 className="text-base font-bold text-slate-900">Check-up with a doctor</h2>
            <p className="text-xs text-slate-500">{isOwner ? 'Ask a doctor to look at this spot in person, by video or by phone.' : 'Bookings for this case'}</p>
          </div>
        </div>
        {isOwner && !open && <button onClick={() => setSlot(true)} data-testid="checkup-book-slot" className="inline-flex items-center gap-2 rounded-full bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700"><CalendarCheck className="h-4 w-4" /> Book a time</button>}
        <BookSlot open={slot} onClose={() => setSlot(false)} predictionId={r.id} onBooked={() => load()} />
        {isOwner && !open && <button onClick={() => setOpen(true)} className="inline-flex items-center gap-2 rounded-full bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700"><CalendarPlus className="h-4 w-4" /> {active.length ? 'Ask for another check-up' : 'Ask for a check-up'}</button>}
      </div>

      {open && (
        <form onSubmit={submit} className="mt-4 grid gap-3 rounded-xl bg-slate-50 p-4 sm:grid-cols-2">
          <label className="text-xs font-semibold text-slate-600">Doctor
            <select className={`${field} mt-1`} value={form.doctor_id} onChange={(e) => setForm({ ...form, doctor_id: e.target.value })}>
              <option value="">Any available doctor</option>
              {doctors.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </label>
          <label className="text-xs font-semibold text-slate-600">How
            <select className={`${field} mt-1`} value={form.mode} onChange={(e) => setForm({ ...form, mode: e.target.value })}>
              {Object.entries(MODES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
          <label className="text-xs font-semibold text-slate-600 sm:col-span-2">What worries you? (optional)
            <textarea className={`${field} mt-1`} rows={2} maxLength={1000} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} placeholder="For example: it has grown and sometimes itches" />
          </label>
          <label className="text-xs font-semibold text-slate-600 sm:col-span-2">When suits you? (optional)
            <input className={`${field} mt-1`} maxLength={200} value={form.preferred} onChange={(e) => setForm({ ...form, preferred: e.target.value })} placeholder="For example: weekday mornings" />
          </label>
          <div className="flex gap-2 sm:col-span-2">
            <button disabled={busy} className="rounded-full bg-brand-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{busy ? 'Sending…' : 'Send request'}</button>
            <button type="button" onClick={() => setOpen(false)} className="rounded-full px-4 py-2 text-sm font-semibold text-slate-600 ring-1 ring-slate-300">Cancel</button>
          </div>
        </form>
      )}
      {msg && <p className="mt-3 text-sm text-slate-700" role="status">{msg}</p>}

      {items.length > 0 && (
        <ul className="mt-4 divide-y divide-slate-100">
          {items.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
              <div>
                <span className={`mr-2 rounded-full px-2 py-0.5 text-[11px] font-bold ${STATUS[a.status][1]}`}>{STATUS[a.status][0]}</span>
                <span className="font-medium text-slate-800">{a.scheduled_at ? when(a.scheduled_at) : `Asked ${parseTime(a.created_at).toLocaleDateString()}`}</span>
                <span className="text-slate-500"> · {MODES[a.mode]}{a.doctor ? ` · ${a.doctor.name}` : ''}{a.location && !/^https:\/\//.test(a.location) ? ` · ${a.location}` : ''}</span>
                {a.doctor_note && <p className="mt-0.5 text-xs text-slate-500">Doctor's note: {a.doctor_note}</p>}
              </div>
              {a.status === 'scheduled' && a.mode === 'video' && /^https:\/\//.test(a.location || '') && <a href={a.location} target="_blank" rel="noreferrer" className="rounded-full bg-brand-600 px-3 py-1 text-xs font-semibold text-white">Join video call</a>}
              {a.status === 'scheduled' && <button onClick={() => saveCalendar(a)} className="inline-flex items-center gap-1 text-xs font-semibold text-brand-600 underline"><Download className="h-3.5 w-3.5" /> Add to calendar</button>}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
