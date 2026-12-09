import { useEffect, useState } from 'react'
import { Cloud, CloudOff, Loader2, Timer, UploadCloud } from 'lucide-react'
import { Badge, Button, Card, CardHeader } from '../../components/ui'
import { useToast } from '../../context/ToastContext'
import useAsync from '../../hooks/useAsync'
import api, { errorMessage } from '../../utils/api'

/** Google Drive backups and the data-retention policy (shown on the Backups page). */
export function DriveCard() {
  const toast = useToast()
  const { data: s, reload } = useAsync(() => api.get('/admin/gdrive').then((r) => r.data).catch(() => null), [])
  const [busy, setBusy] = useState('')
  if (!s) return null
  const connect = async () => {
    try { const { url } = (await api.post('/admin/gdrive/connect')).data; window.open(url, '_blank', 'noopener'); toast.info('Finish in the browser', 'Allow Google Drive, then come back and press Refresh.') } catch (e) { toast.error('Cannot connect', errorMessage(e)) }
  }
  const now = async () => {
    setBusy('up')
    try { const r = (await api.post('/admin/gdrive/backup', null, { timeout: 600000 })).data; toast.success('Uploaded to Google Drive', r.file); reload() } catch (e) { toast.error('Upload failed', errorMessage(e)) } finally { setBusy('') }
  }
  const off = async () => { await api.delete('/admin/gdrive'); reload() }
  return (
    <Card>
      <CardHeader icon={s.connected ? Cloud : CloudOff} title="Google Drive backup"
        subtitle={s.connected ? `Connected to ${s.email}. Every day an encrypted backup goes to the "SkinFair backups" folder; the newest 10 are kept.` : 'Keep an encrypted copy of every daily backup in your own Google Drive. SkinFair can only see the files it creates.'}
        action={<div className="flex flex-wrap gap-2">
          {s.connected ? <>
            <Button onClick={now} disabled={!!busy}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <UploadCloud className="h-4 w-4" />} Back up to Drive now</Button>
            <Button variant="ghost" onClick={off}>Disconnect</Button>
          </> : <>
            <Button onClick={connect} disabled={!s.client_ready}><Cloud className="h-4 w-4" /> Connect Google Drive</Button>
            <Button variant="secondary" onClick={reload}>Refresh</Button>
          </>}
        </div>} />
      <div className="px-5 pb-5 text-sm text-muted">
        {!s.client_ready && !s.connected && <p>First add your Google OAuth client ID and secret in <b>Mail server → Connect with Google</b> (the same Google app is used).</p>}
        {s.last_upload && <p>Last upload: {new Date(s.last_upload * 1000).toLocaleString()} ({s.last_file})</p>}
        {s.last_error && <p className="text-red-600">Last problem: {s.last_error}</p>}
      </div>
    </Card>
  )
}

export function RetentionCard() {
  const toast = useToast()
  const { data: r, reload } = useAsync(() => api.get('/admin/retention').then((x) => x.data).catch(() => null), [])
  const [f, setF] = useState(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (r) setF({ photos_months: r.photos_months || 0, chats_months: r.chats_months || 0 }) }, [r])
  if (!r || !f) return null
  const save = async () => {
    try { await api.put('/admin/retention', f); toast.success('Retention saved', f.photos_months || f.chats_months ? 'Applied every night after a safety backup.' : 'Everything is kept.'); reload() } catch (e) { toast.error('Not saved', errorMessage(e)) }
  }
  const run = async () => {
    if (!window.confirm('Delete photos and messages older than these limits now? A safety backup is made first.')) return
    setBusy(true)
    try { const x = (await api.post('/admin/retention/run', null, { timeout: 600000 })).data; toast.success('Done', x.skipped ? 'Retention is off.' : `${x.photos} photo(s), ${x.messages} message(s) removed.`); reload() } catch (e) { toast.error('Not run', errorMessage(e)) } finally { setBusy(false) }
  }
  const opts = [[0, 'Keep for ever'], [6, '6 months'], [12, '1 year'], [24, '2 years'], [36, '3 years'], [60, '5 years'], [120, '10 years']]
  return (
    <Card>
      <CardHeader icon={Timer} title="Data retention" subtitle="Delete old patient photos and chat messages automatically. Results, reviews and history are kept; a safety backup is made first."
        action={f.photos_months || f.chats_months ? <Badge tone="amber">on</Badge> : <Badge>off</Badge>} />
      <div className="grid gap-3 p-5 sm:grid-cols-[1fr_1fr_auto_auto] sm:items-end">
        <label><span className="label">Delete photos older than</span>
          <select className="input" value={f.photos_months} onChange={(e) => setF({ ...f, photos_months: Number(e.target.value) })}>{opts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
        <label><span className="label">Delete chat messages older than</span>
          <select className="input" value={f.chats_months} onChange={(e) => setF({ ...f, chats_months: Number(e.target.value) })}>{opts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
        <Button onClick={save}>Save</Button>
        <Button variant="secondary" onClick={run} disabled={busy}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Run now</Button>
      </div>
      {r.last_run && <p className="px-5 pb-5 text-xs text-muted">Last run {new Date(r.last_run).toLocaleString()}: {r.last_result?.skipped ? 'nothing to do' : `${r.last_result?.photos ?? 0} photo(s), ${r.last_result?.messages ?? 0} message(s) removed`}.</p>}
    </Card>
  )
}
