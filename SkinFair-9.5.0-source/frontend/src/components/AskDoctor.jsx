import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { CheckCircle2, Loader2, MessageCircle, Send, Stethoscope } from 'lucide-react'
import { Card } from './ui'
import { useAuth } from '../context/AuthContext'
import { useToast } from '../context/ToastContext'
import { dmApi, errorMessage } from '../utils/api'
import { useLiveEvent } from '../utils/live'
import { playTone } from '../utils/sound'

const QUICK = ['Is this serious?', 'What should I do next?', 'Do I need an appointment?']
const QUICK_STAFF = ['Please book a check-up.', 'This looks harmless; keep an eye on it.', 'Please send a closer photo in daylight.']
const STAFF = ['clinician', 'admin', 'super_admin']
const QUICK_ADMIN = ['Please review this result.', 'Is the AI right here?', 'Please assign a doctor.']

/** "Message your doctor" under a result: the patient sends the analysis (and a question) straight to their care
 *  team's chat. Lesion analyses are attached as a card; skin-photo analyses go as a link. */
export default function AskDoctor({ predictionId, skinId, summary, ownerId, ownerName, bare = false, onSent }) {
  const { user } = useAuth()
  const toast = useToast()
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState(false)
  const [online, setOnline] = useState(0)
  const patient = user && user.role === 'patient'
  // the care team writes to the person whose analysis it is (that person's chat with the clinic)
  const staff = user && STAFF.includes(user.role) && ownerId && String(ownerId) !== String(user.id)
  // 9.10: anyone else (a doctor, admin or researcher) on their own analysis writes straight to the admins
  const toAdmin = user && !patient && !staff && (!ownerId || String(ownerId) === String(user.id))
  const thread = patient ? user.id : staff ? ownerId : toAdmin ? user.id : null

  const look = () => { if (patient) dmApi.conversation(user.id).then((d) => setOnline(d?.team_online || 0)).catch(() => {}) }
  useEffect(look, [patient]) // eslint-disable-line react-hooks/exhaustive-deps
  useLiveEvent(['presence'], (ev) => { if (ev.staff) setTimeout(look, 800) })
  useEffect(() => { setSent(false) }, [predictionId, skinId])

  if (!thread || (!predictionId && !skinId)) return null

  const send = async (question) => {
    const q = (question ?? text).trim()
    setBusy(true)
    try {
      const head = skinId ? `About ${staff ? 'your' : 'my'} skin-photo analysis${summary ? ` — ${summary}` : ''}\n/skin-analysis/${skinId}` : ''
      const body = [head, q].filter(Boolean).join('\n') || (staff ? 'About your analysis.' : 'Please have a look at my analysis.')
      await dmApi.send(thread, { body, predictionId: skinId ? undefined : predictionId })
      setSent(true); setText(''); playTone('message'); onSent?.()
      toast.success(staff ? `Sent to ${ownerName || 'the patient'}` : toAdmin ? 'Sent to the admins' : 'Sent to your care team', staff ? 'It is in their messages with the analysis.' : toAdmin ? 'They see it in Messages with the analysis.' : 'An admin passes it to a doctor. You are notified when they reply.')
    } catch (e) { toast.error('Could not send', errorMessage(e)) } finally { setBusy(false) }
  }

  return (
    <Card className={`overflow-hidden p-0 ${bare ? '!shadow-none !ring-0' : ''}`} data-testid="ask-doctor">
      <div className="flex items-center gap-3 bg-gradient-to-r from-brand-600/10 via-accent/5 to-transparent px-4 py-3">
        <span className="relative flex h-10 w-10 flex-none items-center justify-center rounded-2xl bg-brand-600 text-white shadow-button">
          <Stethoscope className="h-5 w-5" />
          {online > 0 && <span className="absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full bg-emerald-500 ring-2 ring-surface" />}
        </span>
        <div className="min-w-0">
          <p className="text-[15px] font-bold text-ink">{staff ? `Message ${ownerName || 'the patient'}` : toAdmin ? 'Message admin' : 'Message the clinic'}</p>
          <p className="text-xs text-muted">{staff ? 'They get this analysis with your note in their messages' : toAdmin ? 'The admins get this analysis with your note, straight away' : online > 0 ? 'A doctor is online now — replies come straight to Messages' : 'An admin reads it first and passes it to the right doctor'}</p>
        </div>
      </div>
      {sent ? (
        <div className="flex flex-wrap items-center gap-3 px-4 py-4 text-sm">
          <CheckCircle2 className="h-5 w-5 text-emerald-500" />
          <span className="text-ink">{staff ? 'Sent with the analysis.' : toAdmin ? 'Sent. The admins have the analysis.' : 'Sent. Your care team has the analysis.'}</span>
          <Link to={staff ? `/messages?u=${ownerId}` : '/messages'} className="ml-auto inline-flex items-center gap-1 font-semibold text-accent"><MessageCircle className="h-4 w-4" /> Open chat</Link>
        </div>
      ) : (
        <div className="space-y-3 px-4 py-4">
          <div className="flex flex-wrap gap-2">
            {(staff ? QUICK_STAFF : toAdmin ? QUICK_ADMIN : QUICK).map((q) => (
              <button key={q} type="button" disabled={busy} onClick={() => send(q)}
                className="rounded-full bg-subtle px-3 py-1.5 text-xs font-semibold text-ink2 ring-1 ring-line transition hover:ring-accent/50 disabled:opacity-50">{q}</button>
            ))}
          </div>
          <form className="flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); send() }}>
            <input value={text} onChange={(e) => setText(e.target.value)} maxLength={2000} placeholder={staff ? 'Write a note…' : 'Write your question…'} className="input flex-1" aria-label={staff ? 'Note for the patient' : 'Question for your doctor'} />
            <button type="submit" disabled={busy} aria-label={toAdmin ? 'Send to admin' : 'Send to doctor'} className="flex h-11 w-11 flex-none items-center justify-center rounded-2xl bg-brand-600 text-white shadow-button transition active:scale-95 disabled:opacity-60">
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            </button>
          </form>
        </div>
      )}
    </Card>
  )
}
