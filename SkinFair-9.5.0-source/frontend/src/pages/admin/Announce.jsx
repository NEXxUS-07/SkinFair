import { useState } from 'react'
import { Loader2, Send } from 'lucide-react'
import { Button, Card, CardHeader, Segmented } from '../../components/ui'
import { useToast } from '../../context/ToastContext'
import { dmApi, adminApi, errorMessage } from '../../utils/api'

const LINKS = [['', 'No link'], ['/appointments', 'Appointments'], ['/predict', 'New analysis'], ['/messages', 'Messages'], ['/history', 'History']]

/** Admin: send a notice to everyone, all patients, all doctors or chosen people. It appears on their bell,
 *  live in the app and as a phone notification. */
export default function Announce() {
  const toast = useToast()
  const [f, setF] = useState({ title: '', text: '', to: 'all', link: '' })
  const [q, setQ] = useState('')
  const [found, setFound] = useState([])
  const [picked, setPicked] = useState([])
  const [busy, setBusy] = useState(false)
  const search = (v) => { setQ(v); if (v.trim().length > 1) dmApi.contacts(v).then(setFound).catch(() => setFound([])); else setFound([]) }
  const ok = f.title.trim().length >= 2 && f.text.trim().length >= 2 && (f.to !== 'people' || picked.length)
  const send = async () => {
    setBusy(true)
    try {
      const r = await adminApi.announce({ title: f.title.trim(), text: f.text.trim(), to: f.to, link: f.link || null, user_ids: f.to === 'people' ? picked.map((u) => u.id) : [] })
      toast.success(`Sent to ${r.sent_to} ${r.sent_to === 1 ? 'person' : 'people'}`, 'They see it on the bell and as a phone notification.')
      setF({ ...f, title: '', text: '' }); setPicked([])
    } catch (e) { toast.error('Could not send', errorMessage(e)) } finally { setBusy(false) }
  }
  const input = 'mt-1 w-full rounded-xl border border-line bg-surface px-3 py-2 text-sm text-ink'
  return (
    <Card data-testid="announce">
      <CardHeader title="Send an alert" subtitle="A short notice on the bell, live in the app and on phones" />
      <div className="space-y-4 px-5 pb-5">
        <div>
          <p className="text-xs font-semibold text-muted">To</p>
          <div className="mt-1"><Segmented value={f.to} onChange={(v) => setF({ ...f, to: v })} options={[['all', 'Everyone'], ['patients', 'Patients'], ['doctors', 'Doctors'], ['people', 'Chosen people']]} /></div>
        </div>
        {f.to === 'people' && (
          <div>
            <div className="flex flex-wrap gap-2">
              {picked.map((u) => <button key={u.id} type="button" onClick={() => setPicked(picked.filter((x) => x.id !== u.id))} className="rounded-full bg-accent-soft px-3 py-1 text-xs font-semibold text-accent">{u.name} ×</button>)}
            </div>
            <input className={input} value={q} onChange={(e) => search(e.target.value)} placeholder="Search by name or e-mail" aria-label="Search people" />
            {found.length > 0 && (
              <ul className="mt-1 max-h-40 overflow-y-auto rounded-xl ring-1 ring-line">
                {found.filter((u) => !picked.some((p) => p.id === u.id)).map((u) => (
                  <li key={u.id}><button type="button" onClick={() => setPicked([...picked, u])} className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-subtle">
                    <span className="truncate font-semibold text-ink">{u.name}</span><span className="truncate text-xs capitalize text-muted">{u.role.replace('_', ' ')}</span></button></li>
                ))}
              </ul>
            )}
          </div>
        )}
        <label className="block text-xs font-semibold text-muted">Title<input className={input} maxLength={120} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="For example: Free mole checks on Saturday" /></label>
        <label className="block text-xs font-semibold text-muted">Message<textarea className={input} rows={3} maxLength={500} value={f.text} onChange={(e) => setF({ ...f, text: e.target.value })} /></label>
        <label className="block text-xs font-semibold text-muted">Opens
          <select className={input} value={f.link} onChange={(e) => setF({ ...f, link: e.target.value })}>{LINKS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
        <div className="flex justify-end"><Button onClick={send} disabled={!ok || busy}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Send</Button></div>
      </div>
    </Card>
  )
}
