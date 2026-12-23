import { useEffect, useState } from 'react'
import { Video } from 'lucide-react'
import { Card } from './ui'
import VideoCallButton from './VideoCallButton'
import { dmApi } from '../utils/api'

/** 9.11 "Video call" menu item: patients call their care team; staff pick a patient and call them now. */
export default function CallPanel({ staff }) {
  const [q, setQ] = useState('')
  const [people, setPeople] = useState([])
  const [pick, setPick] = useState('')
  useEffect(() => {
    if (!staff) return
    const t = setTimeout(() => dmApi.contacts(q).then((r) => setPeople((r || []).filter((u) => u.role === 'patient'))).catch(() => setPeople([])), 250)
    return () => clearTimeout(t)
  }, [q, staff])
  return (
    <Card className="mb-5 flex flex-wrap items-center gap-4 p-5" data-testid="call-panel">
      <span className="flex h-12 w-12 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-700"><Video className="h-6 w-6" /></span>
      <div className="min-w-0 flex-1">
        <p className="text-base font-bold text-ink">Video call</p>
        <p className="text-sm text-muted">{staff ? 'Choose a patient and call now. They get a notification and an e-mail with a Join button.' : 'Talk to your care team face to face now. A doctor gets a notification to join.'}</p>
      </div>
      {staff ? (
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search patient" className="h-10 flex-1 rounded-full border border-line bg-surface px-4 text-sm text-ink sm:w-48" />
          <select value={pick} onChange={(e) => setPick(e.target.value)} className="h-10 flex-1 rounded-full border border-line bg-surface px-3 text-sm text-ink sm:w-56" aria-label="Patient">
            <option value="">Choose a patient…</option>
            {people.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
          {pick && <VideoCallButton userId={pick} label="Call now" className="h-10 px-4" />}
        </div>
      ) : <VideoCallButton label="Call my care team" className="h-11 px-5 text-sm" />}
    </Card>
  )
}
