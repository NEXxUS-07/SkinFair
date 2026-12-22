import { useState } from 'react'
import { Link } from 'react-router-dom'
import { FileText, MessageCircle, Trash2 } from 'lucide-react'
import AskDoctor from './AskDoctor'
import { Modal } from './ui'
import { useAuth } from '../context/AuthContext'
import VideoCallButton from './VideoCallButton'

const STAFF = ['clinician', 'admin', 'super_admin']

/** Two buttons on every analysis: its report, and a message about it (the patient to their care team, the care team
 *  to the patient) with the analysis attached. `kind` is 'lesion' (report at /report/:id) or 'skin'
 *  (/skin-analysis/:id, which has its PDF). */
export default function AnalysisActions({ id, kind = 'lesion', ownerId, ownerName, summary, className = '', size = 'sm', short = false, onDelete }) {
  const { user } = useAuth()
  const [open, setOpen] = useState(false)
  if (!id) return null
  const mine = !ownerId || String(ownerId) === String(user?.id)
  // patients: their doctor; staff: the patient; anyone on their own analysis: the admins (9.10)
  const canMessage = user?.role === 'patient' ? mine : !mine ? STAFF.includes(user?.role) : true
  const toAdmin = user?.role !== 'patient' && mine
  const report = kind === 'skin' ? `/skin-analysis/${id}` : `/report/${id}`
  const btn = size === 'sm'
    ? 'h-9 gap-1.5 rounded-full px-3.5 text-[13px]'
    : 'h-11 gap-2 rounded-2xl px-4 text-sm'
  const stop = (e) => e.stopPropagation()
  return (
    <div className={`flex items-center gap-2 ${className}`} onClick={stop} data-testid="analysis-actions">
      <Link to={report} onClick={stop} className={`inline-flex flex-1 items-center justify-center bg-subtle font-semibold text-ink ring-1 ring-line transition active:scale-[.97] ${btn}`}>
        <FileText className="h-4 w-4" /> Report
      </Link>
      {canMessage && (
        <button type="button" onClick={(e) => { stop(e); setOpen(true) }}
          className={`inline-flex flex-1 items-center justify-center bg-brand-600 font-semibold text-white shadow-button transition active:scale-[.97] ${btn}`}>
          <MessageCircle className="h-4 w-4" /> {toAdmin ? (short ? 'Admin' : 'Message admin') : short ? 'Message' : user?.role === 'patient' ? 'Message doctor' : 'Message patient'}
        </button>
      )}
      {kind === 'lesion' && (user?.role === 'patient' ? mine : !mine && STAFF.includes(user?.role)) && (
        <VideoCallButton userId={user?.role === 'patient' ? undefined : ownerId} predictionId={id} compact />
      )}
      {onDelete && (
        <button type="button" onClick={(e) => { stop(e); onDelete() }} aria-label="Delete analysis" title="Delete" data-testid="analysis-delete"
          className={`inline-flex flex-none items-center justify-center bg-subtle font-semibold text-red-600 ring-1 ring-line transition hover:bg-red-50 active:scale-[.97] dark:hover:bg-red-500/10 ${size === 'sm' ? 'h-9 w-9 rounded-full' : 'h-11 w-11 rounded-2xl'}`}>
          <Trash2 className="h-4 w-4" />
        </button>
      )}
      <Modal open={open} onClose={() => setOpen(false)} title={user?.role === 'patient' ? 'Message the clinic' : toAdmin ? 'Message admin' : `Message ${ownerName || 'the patient'}`}>
        <div className="p-3" onClick={stop}>
          <AskDoctor bare predictionId={kind === 'skin' ? undefined : id} skinId={kind === 'skin' ? id : undefined}
            ownerId={ownerId} ownerName={ownerName} summary={summary} />
        </div>
      </Modal>
    </div>
  )
}
