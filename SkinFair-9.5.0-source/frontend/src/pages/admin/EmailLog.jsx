import { useState } from 'react'
import { MailCheck, RefreshCw, RotateCw } from 'lucide-react'
import { Badge, Button, Card, CardHeader, EmptyState, ErrorAlert, Segmented, Skeleton } from '../../components/ui'
import { useToast } from '../../context/ToastContext'
import useAsync from '../../hooks/useAsync'
import { adminApi, errorMessage } from '../../utils/api'
import { fmtDate, timeAgo } from '../../utils/classes'

const TONE = { sent: 'green', retrying: 'amber', failed: 'red', outbox: 'neutral', pending: 'neutral' }

export default function EmailLog() {
  const toast = useToast()
  const [status, setStatus] = useState('')
  const { data, loading, error, reload } = useAsync(() => adminApi.emailLog({ status: status || undefined, page_size: 100 }), [status])
  const retry = async (id) => {
    try { const r = await adminApi.retryEmail(id); r.status === 'sent' ? toast.success('E-mail sent') : toast.error('Still failing', r.last_error || r.status); reload() } catch (e) { toast.error('Retry failed', errorMessage(e)) }
  }
  const c = data?.counts || {}
  return (
    <Card>
      <CardHeader icon={MailCheck} title="E-mail log" subtitle="Failed e-mails are retried automatically after 5, 15, 60 and 180 minutes"
        action={<div className="flex items-center gap-2"><Segmented value={status} onChange={setStatus} options={[['', `All`], ['sent', `Sent ${c.sent || 0}`], ['retrying', `Retrying ${c.retrying || 0}`], ['failed', `Failed ${c.failed || 0}`], ['outbox', `Outbox ${c.outbox || 0}`]]} />
          <Button size="sm" variant="ghost" onClick={reload} aria-label="Refresh"><RefreshCw className="h-3.5 w-3.5" /></Button></div>} />
      {error && <div className="p-5"><ErrorAlert message={error} onRetry={reload} /></div>}
      {loading ? <div className="p-5"><Skeleton className="h-40" /></div> : !data?.items.length ? <EmptyState icon={MailCheck} title="No e-mails yet" text="Account e-mails appear here once they are sent." /> : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-sm">
            <thead className="bg-subtle/60 text-left text-[11px] uppercase tracking-wide text-muted"><tr><th className="px-5 py-2.5">When</th><th className="px-5 py-2.5">To</th><th className="px-5 py-2.5">Subject</th><th className="px-5 py-2.5">Status</th><th className="px-5 py-2.5" /></tr></thead>
            <tbody className="divide-y divide-line">
              {data.items.map((m) => (
                <tr key={m.id}>
                  <td className="whitespace-nowrap px-5 py-2.5 text-muted" title={fmtDate(m.created_at)}>{timeAgo(m.created_at)}</td>
                  <td className="px-5 py-2.5 text-ink2">{m.to}</td>
                  <td className="max-w-xs px-5 py-2.5"><p className="truncate text-ink">{m.subject}</p>{m.last_error && <p className="truncate text-xs text-red-600 dark:text-red-400" title={m.last_error}>{m.last_error}</p>}</td>
                  <td className="px-5 py-2.5"><Badge tone={TONE[m.status]}>{m.status}{m.attempts > 1 ? ` · ${m.attempts} tries` : ''}</Badge>{m.next_retry_at && m.status === 'retrying' && <p className="mt-0.5 text-[11px] text-muted">next try {fmtDate(m.next_retry_at)}</p>}</td>
                  <td className="px-5 py-2.5 text-right">{['failed', 'retrying'].includes(m.status) && <Button size="sm" variant="secondary" onClick={() => retry(m.id)}><RotateCw className="h-3.5 w-3.5" /> Retry now</Button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  )
}
