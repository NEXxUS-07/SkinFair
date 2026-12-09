import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Download, FileSearch, Search } from 'lucide-react'
import { Button, Card, CardHeader, ClassBadge, EmptyState, ErrorAlert, RiskBadge, Skeleton } from '../../components/ui'
import { useToast } from '../../context/ToastContext'
import useAsync from '../../hooks/useAsync'
import { adminApi, download, errorMessage, historyApi } from '../../utils/api'
import { fmtDate } from '../../utils/classes'

export default function Analyses() {
  const toast = useToast()
  const [q, setQ] = useState('')
  const [search, setSearch] = useState('')
  const [owner, setOwner] = useState('')
  const [page, setPage] = useState(1)
  const users = useAsync(() => adminApi.users(), [])
  const { data, loading, error, reload } = useAsync(() => historyApi.list({ page, page_size: 25, search: search || undefined, user_id: owner || undefined }), [page, search, owner])
  const exportCsv = async () => {
    try { download(await historyApi.exportCsv({ search: search || undefined, user_id: owner || undefined }), 'analyses.csv') } catch (e) { toast.error('Export failed', errorMessage(e)) }
  }
  return (
    <Card>
      <CardHeader icon={FileSearch} title="All patients and analyses" subtitle={data ? `${data.total} analyses` : ' '}
        action={<div className="flex flex-wrap items-center gap-2">
          <form onSubmit={(e) => { e.preventDefault(); setPage(1); setSearch(q) }} className="relative"><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" /><input className="input w-56 pl-9" placeholder="Patient, file, note, class…" value={q} onChange={(e) => setQ(e.target.value)} /></form>
          <select className="input w-48" value={owner} onChange={(e) => { setPage(1); setOwner(e.target.value) }}>
            <option value="">All clinicians</option>
            {(users.data || []).map((u) => <option key={u.id} value={u.id}>{u.full_name}</option>)}
          </select>
          <Button variant="secondary" onClick={exportCsv}><Download className="h-4 w-4" /> CSV</Button></div>} />
      {error && <div className="p-5"><ErrorAlert message={error} onRetry={reload} /></div>}
      {loading ? <div className="p-5"><Skeleton className="h-64" /></div> : !data?.items.length ? <EmptyState icon={FileSearch} title="No analyses found" /> : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-sm">
              <thead className="bg-subtle/60 text-left text-[11px] uppercase tracking-wide text-muted"><tr><th className="px-5 py-2.5">Date</th><th className="px-5 py-2.5">Patient</th><th className="px-5 py-2.5">Result</th><th className="px-5 py-2.5">Confidence</th><th className="px-5 py-2.5">Clinician</th><th /></tr></thead>
              <tbody className="divide-y divide-line">
                {data.items.map((p) => (
                  <tr key={p.id}>
                    <td className="whitespace-nowrap px-5 py-2.5 text-muted">{fmtDate(p.created_at)}</td>
                    <td className="px-5 py-2.5 text-ink">{p.patient_ref || <span className="text-muted">—</span>}</td>
                    <td className="px-5 py-2.5"><div className="flex items-center gap-1.5"><ClassBadge cls={p.predicted_class} /><RiskBadge risk={p.risk_level} short /></div></td>
                    <td className="px-5 py-2.5 tabular-nums text-ink">{(p.confidence * 100).toFixed(1)}%</td>
                    <td className="px-5 py-2.5 text-ink2">{p.user_name || <span className="text-muted">deleted user</span>}</td>
                    <td className="px-5 py-2.5 text-right"><Link to={`/report/${p.id}`} className="text-xs font-semibold text-accent hover:underline">Open</Link></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex items-center justify-between border-t border-line px-5 py-3 text-sm text-muted">
            <span>Page {data.page} of {data.pages}</span>
            <div className="flex gap-2"><Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button><Button size="sm" variant="secondary" disabled={page >= data.pages} onClick={() => setPage(page + 1)}>Next</Button></div>
          </div>
        </>
      )}
    </Card>
  )
}
