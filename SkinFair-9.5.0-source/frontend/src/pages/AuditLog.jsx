import { Fragment, useState } from 'react'
import { ChevronLeft, ChevronRight, Download, ScrollText, Search } from 'lucide-react'
import { Badge, Button, Card, CardHeader, EmptyState, ErrorAlert, PageHeader, Skeleton } from '../components/ui'
import { useToast } from '../context/ToastContext'
import useAsync from '../hooks/useAsync'
import { adminApi, errorMessage } from '../utils/api'
import { fmtDate } from '../utils/classes'

const GROUPS = [['', 'All events'], ['auth.', 'Sign-in & security'], ['prediction.', 'Analyses'], ['patient.', 'Patient records'],
  ['data.', 'Exports'], ['admin.', 'Admin actions'], ['automation.', 'Automations']]
const TONE = { success: 'green', failure: 'red', mfa_required: 'amber' }

export default function AuditLog({ embedded }) {
  const toast = useToast()
  const [f, setF] = useState({ action: '', user: '', patient_ref: '', outcome: '' })
  const [page, setPage] = useState(1)
  const [open, setOpen] = useState(null)
  const params = Object.fromEntries(Object.entries({ ...f, page, page_size: 50 }).filter(([, v]) => v !== ''))
  const log = useAsync(() => adminApi.audit(params), [JSON.stringify(params)])
  const set = (k) => (e) => { setPage(1); setF({ ...f, [k]: e.target.value }) }
  const pages = log.data ? Math.max(1, Math.ceil(log.data.total / 50)) : 1

  const exportCsv = async () => {
    try {
      const blob = await adminApi.auditExport(Object.fromEntries(Object.entries(f).filter(([, v]) => v)))
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = 'audit-log.csv'
      a.click()
      URL.revokeObjectURL(a.href)
    } catch (e) { toast.error('Export failed', errorMessage(e)) }
  }

  return (
    <div className="animate-fadein space-y-6">
      <PageHeader title={embedded ? '' : 'Audit log'} subtitle={embedded ? 'Entries cannot be edited or deleted from the app.' : 'Every sign-in, security change, admin action and every view, change, delete or export of patient data. Entries cannot be edited or deleted from the app.'}>
        <Button variant="secondary" onClick={exportCsv}><Download className="h-4 w-4" /> Export CSV</Button>
      </PageHeader>
      <Card className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4">
        <label><span className="label">Event type</span>
          <select className="input" value={f.action} onChange={set('action')}>{GROUPS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
        <label><span className="label">User e-mail</span>
          <div className="relative"><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" /><input className="input pl-9" value={f.user} onChange={set('user')} placeholder="name@hospital.org" /></div></label>
        <label><span className="label">Patient ID</span><input className="input" value={f.patient_ref} onChange={set('patient_ref')} placeholder="e.g. MRN-10423" /></label>
        <label><span className="label">Outcome</span>
          <select className="input" value={f.outcome} onChange={set('outcome')}>
            <option value="">Any</option><option value="success">Success</option><option value="failure">Failure</option><option value="mfa_required">Waiting for 2FA</option>
          </select></label>
      </Card>
      {log.error && <ErrorAlert message={log.error} onRetry={log.reload} />}
      <Card>
        <CardHeader icon={ScrollText} title="Events" subtitle={log.data ? `${log.data.total.toLocaleString()} matching` : 'Loading…'}
          action={log.data && pages > 1 && (
            <div className="flex items-center gap-2 text-sm text-muted">
              <button className="icon-btn h-9 w-9" disabled={page <= 1} onClick={() => setPage(page - 1)} aria-label="Previous page"><ChevronLeft className="h-4 w-4" /></button>
              {page} / {pages}
              <button className="icon-btn h-9 w-9" disabled={page >= pages} onClick={() => setPage(page + 1)} aria-label="Next page"><ChevronRight className="h-4 w-4" /></button>
            </div>
          )} />
        {log.loading && <div className="p-5"><Skeleton className="h-64" /></div>}
        {log.data && !log.data.items.length && <EmptyState icon={ScrollText} title="No matching events" text="Change the filters to see more." />}
        {log.data?.items.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-sm">
              <thead><tr className="text-left text-xs uppercase tracking-wider text-muted">
                {['When', 'User', 'Event', 'Outcome', 'Record', 'IP'].map((h) => <th key={h} scope="col" className="px-5 py-3 font-medium">{h}</th>)}
              </tr></thead>
              <tbody className="divide-y divide-line/70">
                {log.data.items.map((r) => (
                  <Fragment key={r.id}>
                    <tr onClick={() => setOpen(open === r.id ? null : r.id)} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && setOpen(open === r.id ? null : r.id)}
                      className="cursor-pointer hover:bg-subtle/60 focus:bg-subtle/60 focus:outline-none" aria-expanded={open === r.id}>
                      <td className="whitespace-nowrap px-5 py-3 text-muted">{fmtDate(r.created_at)}</td>
                      <td className="max-w-[220px] truncate px-5 py-3 text-ink">{r.actor_email || '—'}</td>
                      <td className="px-5 py-3 font-mono text-xs text-ink2">{r.action}</td>
                      <td className="px-5 py-3"><Badge tone={TONE[r.outcome] || 'neutral'}>{r.outcome.replace('_', ' ')}</Badge></td>
                      <td className="px-5 py-3 text-ink2">{r.patient_ref ? <span>Patient <b>{r.patient_ref}</b></span> : r.target_type ? `${r.target_type} ${r.target_id?.slice(0, 8) || ''}` : '—'}</td>
                      <td className="px-5 py-3 text-muted">{r.ip || '—'}</td>
                    </tr>
                    {open === r.id && (
                      <tr className="bg-subtle/40"><td colSpan={6} className="px-5 py-3">
                        <dl className="grid gap-x-6 gap-y-1 text-xs sm:grid-cols-2">
                          <div><dt className="inline text-muted">Request ID: </dt><dd className="inline font-mono text-ink2">{r.request_id}</dd></div>
                          <div><dt className="inline text-muted">Target: </dt><dd className="inline font-mono text-ink2">{r.target_type} {r.target_id}</dd></div>
                          <div className="sm:col-span-2"><dt className="inline text-muted">Device: </dt><dd className="inline text-ink2">{r.user_agent || '—'}</dd></div>
                          {r.details && <div className="sm:col-span-2"><dt className="text-muted">Details</dt><dd><pre className="mt-1 overflow-x-auto rounded-xl bg-surface p-2 text-ink2">{JSON.stringify(r.details, null, 2)}</pre></dd></div>}
                        </dl>
                      </td></tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  )
}
