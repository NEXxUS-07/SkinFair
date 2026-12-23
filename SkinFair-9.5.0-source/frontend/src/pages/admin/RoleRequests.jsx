import { useState } from 'react'
import { Check, FlaskConical, Stethoscope, UserCheck, X } from 'lucide-react'
import Avatar from '../../components/Avatar'
import { Badge, Button, Card, CardHeader, ErrorAlert, Skeleton } from '../../components/ui'
import { useToast } from '../../context/ToastContext'
import useAsync from '../../hooks/useAsync'
import api, { errorMessage } from '../../utils/api'
import { useLiveEvent } from '../../utils/live'
import { parseTime } from '../../utils/clock'

const ROLE = { clinician: ['Clinician', Stethoscope], researcher: ['Researcher', FlaskConical] }

/** Super admin: people who asked for a clinician or researcher account. They use the app as patients until decided. */
export default function RoleRequests() {
  const toast = useToast()
  const list = useAsync(() => api.get('/admin/role-requests').then((r) => r.data), [])
  const hist = useAsync(() => api.get('/admin/role-requests/history').then((r) => r.data), [])
  const [busy, setBusy] = useState('')
  useLiveEvent(['role.request'], () => list.reload())
  const decide = async (u, accept) => {
    setBusy(u.id)
    try {
      await api.post(`/admin/role-requests/${u.id}`, { accept })
      toast.success(accept ? 'Approved' : 'Rejected', accept ? `${u.full_name} is now a ${u.requested_role}.` : `${u.full_name} stays a patient.`)
      list.reload(); hist.reload()
    } catch (e) { toast.error('Not saved', errorMessage(e)) } finally { setBusy('') }
  }
  if (list.loading) return <Skeleton className="h-64" />
  if (list.error) return <ErrorAlert message={list.error} onRetry={list.reload} />
  return (
    <div className="space-y-6">
    <Card>
      <CardHeader icon={UserCheck} title="Account requests" subtitle="New accounts are patients. People who need a clinician or researcher account appear here; only a super admin can approve them. They are told the decision by notification and e-mail." />
      {list.data.length === 0 ? (
        <div className="px-5 pb-8 pt-2 text-center">
          <UserCheck className="mx-auto h-8 w-8 text-muted" />
          <p className="mt-2 text-sm font-semibold text-ink">No requests waiting</p>
          <p className="text-xs text-muted">You get a notification the moment someone asks.</p>
        </div>
      ) : (
        <ul className="divide-y divide-line">
          {list.data.map((u) => {
            const [label, Icon] = ROLE[u.requested_role] || [u.requested_role, UserCheck]
            return (
              <li key={u.id} className="flex flex-wrap items-center gap-3 px-5 py-4">
                <Avatar name={u.full_name} src={u.avatar_url} size="h-11 w-11" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-bold text-ink">{u.full_name}</p>
                  <p className="truncate text-xs text-muted">{u.email}{u.email_verified ? '' : ' · e-mail not verified yet'}</p>
                  <p className="mt-1 flex items-center gap-1.5 text-xs"><Badge tone="accent"><Icon className="mr-1 inline h-3 w-3" />{label}</Badge><span className="text-muted">asked {u.requested_at ? parseTime(u.requested_at).toLocaleString() : ''}</span></p>
                </div>
                <div className="flex gap-2">
                  <Button size="sm" variant="secondary" disabled={busy === u.id} onClick={() => decide(u, false)}><X className="h-4 w-4" /> Reject</Button>
                  <Button size="sm" disabled={busy === u.id} onClick={() => decide(u, true)}><Check className="h-4 w-4" /> Approve</Button>
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </Card>
    <Card>
      <CardHeader icon={Check} title="Recent decisions" subtitle="The last approvals and rejections. To change someone's role later, use Users." />
      {!hist.data?.length ? <p className="px-5 pb-6 text-sm text-muted">No decisions yet.</p> : (
        <ul className="divide-y divide-line">
          {hist.data.map((h, i) => (
            <li key={i} className="flex items-center gap-3 px-5 py-3">
              <Avatar name={h.user?.full_name} src={h.user?.avatar_url} size="h-9 w-9" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold text-ink">{h.user?.full_name || 'Deleted account'} <span className="font-normal text-muted">· now {h.user?.role?.replace('_', ' ')}</span></p>
                <p className="truncate text-xs text-muted">{h.accepted ? 'Approved' : 'Rejected'} as {h.role} by {h.by} · {new Date(h.at).toLocaleString()}</p>
              </div>
              <Badge tone={h.accepted ? 'green' : 'red'}>{h.accepted ? 'Approved' : 'Rejected'}</Badge>
            </li>
          ))}
        </ul>
      )}
    </Card>
    </div>
  )
}
