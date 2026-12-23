import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { CalendarCheck, CalendarClock, CalendarPlus, CheckCircle2, Download, History, Inbox, MessageSquare, Plus, Video, XCircle } from 'lucide-react'
import { Badge, Button, Card, EmptyState, ErrorAlert, Modal, PageHeader, Skeleton, Tabs } from '../components/ui'
import { EmberSummary } from '../components/EmberKit'
import { useAuth } from '../context/AuthContext'
import { useToast } from '../context/ToastContext'
import { appointmentApi, chatApi, dmApi, errorMessage, mediaUrl } from '../utils/api'
import { syncAppointmentNotices } from '../utils/native'
import { useLiveEvent } from '../utils/live'
import { MODES, saveCalendar, when } from '../components/CheckupPanel'
import BookSlot from '../components/BookSlot'
import CallPanel from '../components/CallPanel'
import VideoCallButton from '../components/VideoCallButton'
import PayConsult from '../components/PayConsult'
import { parseTime } from '../utils/clock'

const DOCTOR = ['clinician', 'admin', 'super_admin']
const TONE = { requested: 'amber', scheduled: 'green', done: 'neutral', declined: 'red', cancelled: 'neutral' }
const LABEL = { requested: 'Waiting for a doctor', scheduled: 'Booked', done: 'Done', declined: 'Declined', cancelled: 'Cancelled' }

const localInput = (d) => {
  const x = new Date(d.getTime() - d.getTimezoneOffset() * 60000)
  return x.toISOString().slice(0, 16)
}

function BookModal({ a, onClose, onDone }) {
  const start = a.scheduled_at ? parseTime(a.scheduled_at) : (() => { const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(10, 0, 0, 0); return d })()
  const [f, setF] = useState({ at: localInput(start), duration_min: a.duration_min || 20, mode: a.mode, location: a.location || '', note: '' })
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const save = async () => {
    setBusy(true); setErr('')
    try {
      await appointmentApi.schedule(a.id, { scheduled_at: new Date(f.at).toISOString(), duration_min: Number(f.duration_min),
        mode: f.mode, location: f.location || null, note: f.note || null })
      onDone(a.status === 'scheduled' ? 'Check-up moved' : 'Check-up booked')
    } catch (e) { setErr(errorMessage(e)) } finally { setBusy(false) }
  }
  const input = 'mt-1 w-full rounded-xl border border-line bg-surface px-3 py-2 text-sm text-ink'
  return (
    <Modal open onClose={onClose} title={a.status === 'scheduled' ? 'Move the check-up' : `Book a check-up for ${a.patient.name}`}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Book'}</Button></>}>
      {a.preferred && <p className="mb-3 rounded-xl bg-accent-soft px-3 py-2 text-sm text-accent">Patient prefers: {a.preferred}</p>}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-xs font-semibold text-muted sm:col-span-2">Date and time<input type="datetime-local" className={input} value={f.at} onChange={(e) => setF({ ...f, at: e.target.value })} /></label>
        <label className="text-xs font-semibold text-muted">Length
          <select className={input} value={f.duration_min} onChange={(e) => setF({ ...f, duration_min: e.target.value })}>{[10, 15, 20, 30, 45, 60].map((m) => <option key={m} value={m}>{m} minutes</option>)}</select></label>
        <label className="text-xs font-semibold text-muted">How
          <select className={input} value={f.mode} onChange={(e) => setF({ ...f, mode: e.target.value })}>{Object.entries(MODES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <label className="text-xs font-semibold text-muted sm:col-span-2">{f.mode === 'video' ? 'Video link' : f.mode === 'phone' ? 'Phone number to call' : 'Where'}
          <input className={input} maxLength={300} value={f.location} onChange={(e) => setF({ ...f, location: e.target.value })} placeholder={f.mode === 'video' ? 'Leave empty for an automatic private video link' : f.mode === 'phone' ? 'We will call you on…' : 'Clinic, room'} /></label>
        <label className="text-xs font-semibold text-muted sm:col-span-2">Note for the patient (optional)
          <textarea className={input} rows={2} maxLength={1000} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} placeholder="For example: bring earlier photos" /></label>
      </div>
      {err && <p className="mt-3 text-sm text-red-600" role="alert">{err}</p>}
    </Modal>
  )
}

/** Admin or doctor: book a check-up for any patient of the clinic, without waiting for a request.
 *  The patient (and the doctor) are told straight away, on the bell, by push and by e-mail. */
function NewCheckupModal({ me, onClose, onDone }) {
  const tomorrow = (() => { const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(10, 0, 0, 0); return d })()
  const [q, setQ] = useState('')
  const [people, setPeople] = useState([])
  const [patient, setPatient] = useState(null)
  const [doctors, setDoctors] = useState([])
  const [f, setF] = useState({ at: localInput(tomorrow), duration_min: 20, mode: 'video', location: '', reason: '', doctor_id: me.role === 'clinician' ? String(me.id) : '' })
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => { appointmentApi.doctors().then(setDoctors).catch(() => setDoctors([])) }, [])
  useEffect(() => {
    const t = setTimeout(() => dmApi.contacts(q).then((r) => setPeople(r.filter((u) => u.role === 'patient'))).catch(() => setPeople([])), 250)
    return () => clearTimeout(t)
  }, [q])
  const save = async () => {
    if (!patient) { setErr('Choose a patient first.'); return }
    setBusy(true); setErr('')
    try {
      await appointmentApi.book({ patient_id: patient.id, doctor_id: f.doctor_id || null, scheduled_at: new Date(f.at).toISOString(),
        duration_min: Number(f.duration_min), mode: f.mode, location: f.location || null, reason: f.reason || null })
      onDone(`Check-up booked for ${patient.name}`)
    } catch (e) { setErr(errorMessage(e)) } finally { setBusy(false) }
  }
  const input = 'mt-1 w-full rounded-xl border border-line bg-surface px-3 py-2 text-sm text-ink'
  return (
    <Modal open onClose={onClose} title="Book a check-up for a patient"
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save} disabled={busy || !patient || (!f.doctor_id && me.role !== 'clinician')}>{busy ? 'Booking…' : 'Book and tell them'}</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <p className="text-xs font-semibold text-muted">Patient</p>
          {patient ? (
            <div className="mt-1 flex items-center justify-between gap-2 rounded-xl bg-accent-soft px-3 py-2 text-sm">
              <span className="min-w-0 truncate font-semibold text-ink">{patient.name} <span className="font-normal text-muted">· {patient.email}</span></span>
              <button type="button" className="text-xs font-semibold text-accent" onClick={() => setPatient(null)}>Change</button>
            </div>
          ) : (
            <>
              <input className={input} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name or e-mail" aria-label="Search patients" />
              <ul className="mt-1 max-h-40 overflow-y-auto rounded-xl ring-1 ring-line">
                {people.length ? people.map((u) => (
                  <li key={u.id}><button type="button" onClick={() => setPatient(u)} className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-subtle">
                    <span className="truncate font-semibold text-ink">{u.name}</span><span className="truncate text-xs text-muted">{u.email}</span></button></li>
                )) : <li className="px-3 py-2 text-sm text-muted">No patients found</li>}
              </ul>
            </>
          )}
        </div>
        <label className="text-xs font-semibold text-muted sm:col-span-2">Doctor
          <select className={input} value={f.doctor_id} onChange={(e) => setF({ ...f, doctor_id: e.target.value })}>
            <option value="">{me.role === 'clinician' ? 'Me' : 'Choose a doctor…'}</option>
            {doctors.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select></label>
        <label className="text-xs font-semibold text-muted sm:col-span-2">Date and time<input type="datetime-local" className={input} value={f.at} onChange={(e) => setF({ ...f, at: e.target.value })} /></label>
        <label className="text-xs font-semibold text-muted">Length
          <select className={input} value={f.duration_min} onChange={(e) => setF({ ...f, duration_min: e.target.value })}>{[10, 15, 20, 30, 45, 60].map((m) => <option key={m} value={m}>{m} minutes</option>)}</select></label>
        <label className="text-xs font-semibold text-muted">How
          <select className={input} value={f.mode} onChange={(e) => setF({ ...f, mode: e.target.value })}>{Object.entries(MODES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        {f.mode !== 'video' && <label className="text-xs font-semibold text-muted sm:col-span-2">{f.mode === 'phone' ? 'Phone number to call' : 'Where'}
          <input className={input} maxLength={300} value={f.location} onChange={(e) => setF({ ...f, location: e.target.value })} placeholder={f.mode === 'phone' ? 'We will call you on…' : 'Clinic, room'} /></label>}
        <label className="text-xs font-semibold text-muted sm:col-span-2">Reason (the patient sees this)
          <textarea className={input} rows={2} maxLength={1000} value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} placeholder="For example: follow-up of the mole on your back" /></label>
      </div>
      {f.mode === 'video' && <p className="mt-3 text-xs text-muted">A private video link is made automatically.</p>}
      {err && <p className="mt-3 text-sm text-red-600" role="alert">{err}</p>}
    </Modal>
  )
}

function Row({ a, doctor, onBook, onAction }) {
  return (
    <li className="flex flex-wrap items-center gap-4 px-5 py-4">
      {a.case?.image_url
        ? <img src={mediaUrl(a.case.image_url)} alt="" className="h-14 w-14 flex-none rounded-2xl object-cover" />
        : <span className="flex h-14 w-14 flex-none items-center justify-center rounded-2xl bg-accent-soft text-accent"><CalendarClock className="h-6 w-6" /></span>}
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={TONE[a.status]}>{LABEL[a.status]}</Badge>
          <p className="font-semibold text-ink">{a.scheduled_at ? when(a.scheduled_at) : `Asked ${parseTime(a.created_at).toLocaleDateString()}`}</p>
        </div>
        <p className="mt-0.5 text-sm text-muted">
          {doctor ? a.patient.name : a.doctor ? a.doctor.name : 'Any available doctor'} · {MODES[a.mode]}{a.scheduled_at ? ` · ${a.duration_min} min` : ''}{a.location && !/^https:\/\//.test(a.location) ? ` · ${a.location}` : ''}
          {a.case && <> · {a.case.class_name}</>}
        </p>
        {a.reason && <p className="mt-1 text-sm text-ink2">“{a.reason}”</p>}
        {a.preferred && a.status === 'requested' && <p className="mt-0.5 text-xs text-muted">Prefers {a.preferred}</p>}
        {a.doctor_note && <p className="mt-0.5 text-xs text-muted">Note: {a.doctor_note}</p>}
      </div>
      <div className="flex flex-wrap gap-2">
        {a.case && <Link to={`/report/${a.case.id}?chat=1`} className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold text-ink2 ring-1 ring-inset ring-line hover:bg-subtle"><MessageSquare className="h-3.5 w-3.5" /> Case &amp; chat</Link>}
        {a.status === 'scheduled' && a.mode === 'video' && /^https:\/\//.test(a.location || '') && <Link to={`/consult/${a.id}`} data-testid="join-consult" className="inline-flex items-center gap-1.5 rounded-full bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white"><Video className="h-3.5 w-3.5" /> Join video call</Link>}
        {a.status === 'scheduled' && <Button size="sm" variant="secondary" onClick={() => saveCalendar(a)}><Download className="h-3.5 w-3.5" /> Calendar</Button>}
        {!doctor && a.status === 'scheduled' && (a.mine || a.for_me) && <PayConsult appointmentId={a.id} />}
        {doctor && a.status === 'requested' && <Button size="sm" onClick={() => onBook(a)}><CalendarCheck className="h-3.5 w-3.5" /> Book</Button>}
        {doctor && a.status === 'requested' && <Button size="sm" variant="secondary" onClick={() => onAction('decline', a)}>Decline</Button>}
        {doctor && a.status === 'scheduled' && <Button size="sm" variant="secondary" onClick={() => onBook(a)}>Move</Button>}
        {doctor && a.status === 'scheduled' && <Button size="sm" variant="secondary" onClick={() => onAction('done', a)}><CheckCircle2 className="h-3.5 w-3.5" /> Done</Button>}
        {['requested', 'scheduled'].includes(a.status) && (a.mine || a.for_me) && <Button size="sm" variant="ghost" onClick={() => onAction('cancel', a)}><XCircle className="h-3.5 w-3.5" /> Cancel</Button>}
      </div>
    </li>
  )
}

function Messages() {
  const [rows, setRows] = useState(null)
  const [err, setErr] = useState('')
  const load = () => chatApi.inbox().then(setRows).catch((e) => setErr(errorMessage(e)))
  useEffect(() => { load() }, [])
  useLiveEvent(['case.message'], () => load())
  if (err) return <div className="p-5"><ErrorAlert message={err} onRetry={load} /></div>
  if (!rows) return <div className="space-y-3 p-5"><Skeleton className="h-16" /><Skeleton className="h-16" /></div>
  if (!rows.length) return <EmptyState icon={MessageSquare} title="No messages yet" text="Open any analysis and use “Messages about this case” at the bottom to talk with the patient or the doctor." />
  return (
    <ul className="divide-y divide-line">
      {rows.map((c) => (
        <li key={c.case}>
          <Link to={`/report/${c.case}?chat=1`} className="flex items-center gap-4 px-5 py-4 hover:bg-subtle">
            <img src={mediaUrl(c.image_url)} alt="" className="h-12 w-12 flex-none rounded-2xl object-cover" />
            <div className="min-w-0 flex-1">
              <p className="truncate font-semibold text-ink">{c.patient || 'Patient'}{c.patient_ref ? ` · ${c.patient_ref}` : ''} <span className="font-normal text-muted">· {c.class_name}</span></p>
              <p className={`truncate text-sm ${c.unread ? 'font-semibold text-ink' : 'text-muted'}`}>{c.preview}</p>
            </div>
            <div className="flex flex-none flex-col items-end gap-1">
              <span className="text-xs text-muted">{parseTime(c.last_at).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })}</span>
              {c.unread > 0 && <span className="rounded-full bg-brand-600 px-2 py-0.5 text-[11px] font-bold text-white">{c.unread}</span>}
            </div>
          </Link>
        </li>
      ))}
    </ul>
  )
}

/** Check-ups (patients ask, doctors book) and the inbox of case messages. */
export default function Appointments() {
  const { user } = useAuth()
  const toast = useToast()
  const doctor = DOCTOR.includes(user?.role)
  const [params, setParams] = useSearchParams()
  const tab = params.get('tab') || (doctor ? 'requests' : 'upcoming')
  const [rows, setRows] = useState(null)
  const [err, setErr] = useState('')
  const [book, setBook] = useState(null)
  const [fresh, setFresh] = useState(false)
  const [booking, setBooking] = useState(false)

  const load = () => {
    if (tab === 'messages') return
    setErr('')
    appointmentApi.list(tab).then((r) => { setRows(r); syncAppointmentNotices(r) }).catch((e) => setErr(errorMessage(e)))
  }
  useEffect(() => { setRows(null); load() }, [tab]) // eslint-disable-line react-hooks/exhaustive-deps
  useLiveEvent(['appointment.'], () => load())

  const act = async (kind, a) => {
    try {
      if (kind === 'decline') {
        const note = window.prompt('Reason for the patient (optional)', '')
        if (note === null) return
        await appointmentApi.decline(a.id, note || null); toast.success('Request declined')
      } else if (kind === 'cancel') {
        if (!window.confirm('Cancel this check-up?')) return
        await appointmentApi.cancel(a.id); toast.success('Check-up cancelled')
      } else if (kind === 'done') {
        await appointmentApi.done(a.id); toast.success('Marked as done')
      }
      load()
    } catch (e) { toast.error(errorMessage(e)) }
  }

  const tabs = [['upcoming', 'Upcoming', CalendarCheck], ['requests', doctor ? 'Requests' : 'Waiting', Inbox], ['past', 'Past', History], ['messages', 'Messages', MessageSquare]]
  return (
    <div>
      <PageHeader eyebrow="Care team" title={doctor ? 'Appointments & messages' : 'My check-ups'}
        subtitle={doctor ? 'Book check-ups that patients ask for, and answer messages about their cases.' : 'Ask a doctor for a check-up from any result, and talk with them about it.'}>
        {doctor && <Button onClick={() => setFresh(true)} data-testid="book-new"><Plus className="h-4 w-4" /> Book for a patient</Button>}
        {!doctor && <Button onClick={() => setBooking(true)} data-testid="book-slot-open"><CalendarPlus className="h-4 w-4" /> Book a check-up</Button>}
        {!doctor && <VideoCallButton label="Video call now" className="h-10 px-4" />}
        {!doctor && <Link to="/history" className="inline-flex items-center gap-2 rounded-full bg-subtle px-4 py-2.5 text-sm font-semibold text-ink ring-1 ring-line">Ask from a result</Link>}
      </PageHeader>
      <BookSlot open={booking} onClose={() => setBooking(false)} onBooked={() => load()} />
      {params.get('call') === '1' && <CallPanel staff={doctor} />}
      <EmberSummary caption={tab === 'requests' ? (doctor ? 'Requests waiting' : 'Waiting for a doctor') : tab === 'past' ? 'Past check-ups' : tab === 'messages' ? 'Case messages' : 'Upcoming check-ups'} value={rows?.length ?? 0}
        chips={tab === 'upcoming' && rows ? [['Video ', rows.filter((a) => a.mode === 'video').length, 'bg-ember'], ['In person ', rows.filter((a) => a.mode !== 'video').length, 'bg-white']] : []} />
      <Card>
        <div className="px-3 pt-1"><Tabs tabs={tabs} value={tab} onChange={(v) => setParams({ tab: v })} /></div>
        {tab === 'messages' ? <Messages /> : err ? <div className="p-5"><ErrorAlert message={err} onRetry={load} /></div>
          : !rows ? <div className="space-y-3 p-5"><Skeleton className="h-16" /><Skeleton className="h-16" /></div>
            : !rows.length ? (
              <EmptyState icon={CalendarClock} title={tab === 'requests' ? (doctor ? 'No requests waiting' : 'Nothing waiting') : tab === 'past' ? 'Nothing here yet' : 'No upcoming check-ups'}
                text={doctor ? 'Requests from patients appear here as soon as they are sent.' : 'Open a result and choose “Ask for a check-up”.'} />
            ) : <ul className="divide-y divide-line">{rows.map((a) => <Row key={a.id} a={a} doctor={doctor && !a.mine} onBook={setBook} onAction={act} />)}</ul>}
      </Card>
      {fresh && <NewCheckupModal me={user} onClose={() => setFresh(false)} onDone={(m) => { setFresh(false); toast.success(m); setParams({ tab: 'upcoming' }); load() }} />}
      {book && <BookModal a={book} onClose={() => setBook(null)} onDone={(m) => { setBook(null); toast.success(m); load() }} />}
    </div>
  )
}
