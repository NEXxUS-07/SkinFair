import { useState } from 'react'
import { CheckCircle2, Hospital, Loader2, Siren } from 'lucide-react'
import { useToast } from '../context/ToastContext'
import { errorMessage, reviewApi } from '../utils/api'

// 10.3 review queue: one tap answers the patient (they get a bell + phone alert) and files the review
export const REPLIES = [
  ['ok', 'Looks fine', CheckCircle2, 'bg-emerald-600', { status: 'confirmed', source: 'clinical', note: 'A doctor checked your photo: it looks as the AI said. Take a new photo in 3 months, or sooner if it changes.' }],
  ['visit', 'Book a visit', Hospital, 'bg-amber-600', { status: 'inconclusive', source: 'clinical', note: 'A doctor checked your photo and would like to see it in person. Please book a visit in the next few weeks.' }],
  ['urgent', 'Urgent', Siren, 'bg-red-600', { status: 'inconclusive', source: 'clinical', note: 'A doctor checked your photo and wants you seen soon. Please book a dermatology appointment within a week.' }],
]

/** One-tap replies on a queue item, with undo (back to waiting). */
export default function QuickReplies({ id, onDone }) {
  const toast = useToast()
  const [busy, setBusy] = useState('')
  const send = async (key, body) => {
    setBusy(key)
    try {
      await reviewApi.save(id, body)
      toast.success('Reply sent', 'The patient was told.', { action: { label: 'Undo', onClick: () => reviewApi.save(id, { status: 'pending' }).then(onDone).catch(() => {}) } })
      onDone?.()
    } catch (e) { toast.error('Not sent', errorMessage(e)) } finally { setBusy('') }
  }
  return (
    <div className="flex flex-wrap gap-1.5" data-testid="quick-replies">
      {REPLIES.map(([key, label, Icon, bg, body]) => (
        <button key={key} type="button" disabled={!!busy} onClick={() => send(key, body)} data-testid={`qr-${key}`}
          className={`press inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[12px] font-extrabold text-white disabled:opacity-60 ${bg}`}>
          {busy === key ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Icon className="h-3.5 w-3.5" />}{label}
        </button>
      ))}
    </div>
  )
}
