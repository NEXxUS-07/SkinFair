import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Loader2, Video } from 'lucide-react'
import { useToast } from '../context/ToastContext'
import { appointmentApi, errorMessage } from '../utils/api'

/** 9.11: start a private video call now. Staff call a patient (userId); patients call their care team (no userId).
 *  The other person gets a "Join the video call" notification and e-mail; the call opens in the in-app consult screen. */
export default function VideoCallButton({ userId, predictionId, label = 'Video call', className = '', compact = false }) {
  const [busy, setBusy] = useState(false)
  const nav = useNavigate()
  const toast = useToast()
  const start = async (e) => {
    e?.stopPropagation?.()
    setBusy(true)
    try {
      const a = await appointmentApi.call({ user_id: userId || undefined, prediction_id: predictionId || undefined })
      toast.success('Calling…', `${a.mine ? a.doctor?.name : a.patient?.name} is told to join.`)
      nav(`/consult/${a.id}`)
    } catch (err) { toast.error('Could not start the call', errorMessage(err)) } finally { setBusy(false) }
  }
  return (
    <button type="button" onClick={start} disabled={busy} data-testid="video-call" title="Start a video call now"
      className={`inline-flex flex-none items-center justify-center gap-1.5 rounded-full bg-emerald-700 font-semibold text-white shadow-button transition hover:bg-emerald-800 active:scale-[.97] disabled:opacity-60 ${compact ? 'h-9 w-9' : 'h-9 px-3.5 text-[13px]'} ${className}`}>
      {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Video className="h-4 w-4" />}
      {!compact && <span>{label}</span>}
    </button>
  )
}
