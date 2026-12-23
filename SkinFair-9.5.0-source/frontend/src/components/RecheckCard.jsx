import { useEffect, useState } from 'react'
import { BellRing, CalendarClock, Check, Loader2, X } from 'lucide-react'
import { recheckApi, errorMessage } from '../utils/api'
import { cancelNotice, scheduleNotice } from '../utils/native'
import { parseTime } from '../utils/clock'
import { useToast } from '../context/ToastContext'

const WEEKS = [2, 4, 8, 12]
const fmt = (d) => parseTime(d).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })

/** 9.13: "Re-check this spot in N weeks". The server tells the person on the day (app, e-mail) and the phone shows its
 *  own notification at 10:00 that day, even offline. kind: "lesion" or "skin". */
export default function RecheckCard({ kind, id, label = 'this spot', className = '' }) {
  const toast = useToast()
  const [cur, setCur] = useState(null)
  const [busy, setBusy] = useState(0)
  useEffect(() => {
    let alive = true
    recheckApi.list().then((rows) => { if (alive) setCur(rows.find((r) => r.analysis_id === String(id)) || null) }).catch(() => {})
    return () => { alive = false }
  }, [id])
  const set = async (w) => {
    setBusy(w)
    try {
      const r = await recheckApi.add(kind, id, w)
      setCur(r)
      const at = parseTime(r.due_at); at.setHours(10, 0, 0, 0)
      await scheduleNotice(`recheck:${r.id}`, 'Time to re-check your spot', `Take a new photo of ${r.label} to see if it has changed.`, at)
      toast.success('Reminder set', `We will remind you on ${fmt(r.due_at)}.`)
    } catch (e) { toast.error('Could not set the reminder', errorMessage(e)) } finally { setBusy(0) }
  }
  const clear = async () => {
    if (!cur) return
    setBusy(-1)
    try { await recheckApi.done(cur.id); await cancelNotice(`recheck:${cur.id}`); setCur(null) } catch (e) { toast.error('Could not remove it', errorMessage(e)) } finally { setBusy(0) }
  }
  return (
    <section data-testid="recheck-card" className={`card-press relative overflow-hidden rounded-3xl bg-surface p-4 shadow-card ring-1 ring-black/[.03] dark:ring-line ${className}`}>
      <div className="flex items-start gap-3">
        <span className="flex h-10 w-10 flex-none items-center justify-center rounded-2xl bg-accent-soft text-accent"><CalendarClock className="h-5 w-5" /></span>
        <div className="min-w-0 flex-1">
          <p className="text-[15px] font-bold text-ink">Re-check {label}</p>
          <p className="text-xs text-muted">{cur ? <>Reminder on <b className="text-ink">{fmt(cur.due_at)}</b>. Take a new photo then to see if it has changed.</> : 'Spots that change need a doctor. We will remind you to take a new photo.'}</p>
        </div>
        {cur && <button type="button" onClick={clear} aria-label="Remove the reminder" className="rounded-full p-1.5 text-muted hover:bg-subtle hover:text-ink">{busy === -1 ? <Loader2 className="h-4 w-4 animate-spin" /> : <X className="h-4 w-4" />}</button>}
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        {WEEKS.map((w) => {
          const on = cur && Math.abs(parseTime(cur.due_at) - Date.now() - w * 7 * 864e5) < 2 * 864e5
          return (
            <button key={w} type="button" onClick={() => set(w)} disabled={!!busy} data-testid={`recheck-${w}`}
              className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-bold transition active:scale-95 ${on ? 'bg-accent text-white shadow-[0_8px_20px_-8px_rgb(var(--accent)/.8)]' : 'bg-subtle text-ink2 hover:bg-accent-soft hover:text-accent'}`}>
              {busy === w ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : on ? <Check className="h-3.5 w-3.5" /> : <BellRing className="h-3.5 w-3.5" />} {w} weeks
            </button>
          )
        })}
      </div>
    </section>
  )
}
