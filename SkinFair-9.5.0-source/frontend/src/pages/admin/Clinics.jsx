import { useState } from 'react'
import { Building2, Loader2, Plus } from 'lucide-react'
import { Badge, Button, Card, CardHeader, ErrorAlert, Skeleton } from '../../components/ui'
import { useAuth } from '../../context/AuthContext'
import { useToast } from '../../context/ToastContext'
import useAsync from '../../hooks/useAsync'
import api, { errorMessage } from '../../utils/api'

/** Several clinics on one server: each clinic's staff and patients only see each other. */
export default function Clinics() {
  const { user } = useAuth()
  const toast = useToast()
  const superAdmin = user?.role === 'super_admin'
  const clinics = useAsync(() => api.get('/admin/clinics').then((r) => r.data), [])
  const users = useAsync(() => (superAdmin ? api.get('/admin/users').then((r) => r.data) : Promise.resolve([])), [])
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const add = async (e) => {
    e.preventDefault()
    setBusy(true)
    try { await api.post('/admin/clinics', { name }); setName(''); toast.success('Clinic added'); clinics.reload() } catch (e2) { toast.error('Not added', errorMessage(e2)) } finally { setBusy(false) }
  }
  const move = async (uid, cid) => {
    try { const r = (await api.put(`/admin/users/${uid}/clinic`, { clinic_id: cid })).data; toast.success('Moved', `Now in ${r.clinic}`); users.reload(); clinics.reload() } catch (e) { toast.error('Not moved', errorMessage(e)) }
  }
  if (clinics.loading) return <Skeleton className="h-64" />
  if (clinics.error) return <ErrorAlert message={clinics.error} onRetry={clinics.reload} />
  const byId = Object.fromEntries((clinics.data || []).map((c) => [c.id, c]))
  return (
    <div className="space-y-6">
      <Card>
        <CardHeader icon={Building2} title="Clinics" subtitle="Admins and doctors see only the patients, cases and accounts of their own clinic. The super admin sees all." />
        <ul className="divide-y divide-line">
          {clinics.data.map((c) => (
            <li key={c.id} className="flex items-center gap-3 px-5 py-3 text-sm"><Building2 className="h-4 w-4 text-accent" /><span className="flex-1 font-semibold text-ink">{c.name}</span><Badge>{c.members} account{c.members === 1 ? '' : 's'}</Badge></li>
          ))}
        </ul>
        {superAdmin && (
          <form onSubmit={add} className="flex gap-2 border-t border-line p-4">
            <input className="input flex-1" placeholder="New clinic name, e.g. North Skin Centre" value={name} onChange={(e) => setName(e.target.value)} minLength={2} maxLength={120} required />
            <Button disabled={busy}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />} Add clinic</Button>
          </form>
        )}
      </Card>
      {superAdmin && users.data?.length > 0 && clinics.data.length > 1 && (
        <Card>
          <CardHeader title="Who belongs where" subtitle="Move an account to another clinic. New accounts join the clinic of the admin who creates them." />
          <ul className="divide-y divide-line">
            {users.data.map((u) => (
              <li key={u.id} className="flex flex-wrap items-center gap-3 px-5 py-2.5 text-sm">
                <span className="min-w-0 flex-1"><span className="font-medium text-ink">{u.full_name}</span> <span className="text-muted">· {u.email} · {u.role}</span></span>
                <select className="input w-56" value={u.clinic_id || ''} onChange={(e) => move(u.id, e.target.value)} aria-label={`Clinic of ${u.full_name}`}>
                  {!u.clinic_id && <option value="">(none)</option>}
                  {clinics.data.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
                {u.clinic_id && !byId[u.clinic_id] && <Badge tone="amber">unknown clinic</Badge>}
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  )
}
