import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Camera, Download, FileSearch, Search, Trash2 } from 'lucide-react'
import { Button, Card, CardHeader, ClassBadge, EmptyState, ErrorAlert, RiskBadge, Skeleton } from '../../components/ui'
import { useToast } from '../../context/ToastContext'
import useAsync from '../../hooks/useAsync'
import { adminApi, download, errorMessage, historyApi, mediaUrl, skinApi } from '../../utils/api'
import { fmtDate } from '../../utils/classes'
import { skinLabel } from '../../utils/conditions'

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
  const remove = async (p) => {
    if (!window.confirm(`Delete this analysis by ${p.user_name || 'a deleted user'} permanently? The photo and its chat go too.`)) return
    try { await historyApi.remove(p.id); toast.success('Analysis deleted'); reload() } catch (e) { toast.error('Delete failed', errorMessage(e)) }
  }
  return (
    <div className="space-y-4">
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
                    <td className="whitespace-nowrap px-5 py-2.5 text-right"><Link to={`/report/${p.id}`} className="text-xs font-semibold text-accent hover:underline">Open</Link>
                      <button type="button" onClick={() => remove(p)} title="Delete" aria-label="Delete analysis" data-testid="admin-analysis-delete" className="ml-2 rounded-lg p-1.5 align-middle text-muted hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-500/10"><Trash2 className="h-4 w-4" /></button></td>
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
    <SkinAnalyses owner={owner} />
    </div>
  )
}

/** Everyone's skin-photo analyses (the Results page shows each person only their own). */
function SkinAnalyses({ owner }) {
  const toast = useToast()
  const { data, loading, error, reload } = useAsync(() => skinApi.recent(100, { user_id: owner || undefined }), [owner])
  const remove = async (a) => {
    if (!window.confirm(`Delete this skin photo analysis by ${a.owner?.name || 'a deleted user'} permanently?`)) return
    try { await skinApi.remove(a.id); toast.success('Analysis deleted'); reload() } catch (e) { toast.error('Delete failed', errorMessage(e)) }
  }
  const items = Array.isArray(data) ? data : []
  return (
    <Card data-testid="admin-skin-analyses">
      <CardHeader icon={Camera} title="Skin photo analyses" subtitle={data ? `${items.length} newest, all users` : ' '} />
      {error && <div className="p-5"><ErrorAlert message={error} onRetry={reload} /></div>}
      {loading ? <div className="p-5"><Skeleton className="h-40" /></div> : !items.length ? <EmptyState icon={Camera} title="No skin photo analyses" /> : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead className="bg-subtle/60 text-left text-[11px] uppercase tracking-wide text-muted"><tr><th className="px-5 py-2.5">Photo</th><th className="px-5 py-2.5">Date</th><th className="px-5 py-2.5">Result</th><th className="px-5 py-2.5">Likelihood</th><th className="px-5 py-2.5">By</th><th /></tr></thead>
            <tbody className="divide-y divide-line">
              {items.map((a) => (
                <tr key={a.id}>
                  <td className="px-5 py-2">{a.image_url ? <img src={mediaUrl(a.image_url)} alt="" loading="lazy" className="h-10 w-14 rounded-lg object-cover ring-1 ring-line" /> : <Camera className="h-5 w-5 text-muted" />}</td>
                  <td className="whitespace-nowrap px-5 py-2 text-muted">{fmtDate(a.created_at)}</td>
                  <td className="px-5 py-2 font-semibold text-ink">{skinLabel(a.top_condition) || 'Skin photo'}</td>
                  <td className="px-5 py-2 tabular-nums text-ink">{a.probability != null ? `${Math.round(a.probability * 100)}%` : '—'}</td>
                  <td className="px-5 py-2 text-ink2">{a.owner?.name || <span className="text-muted">deleted user</span>}</td>
                  <td className="whitespace-nowrap px-5 py-2 text-right"><Link to={`/skin-analysis/${a.id}`} className="text-xs font-semibold text-accent hover:underline">Open</Link>
                    <button type="button" onClick={() => remove(a)} title="Delete" aria-label="Delete skin analysis" data-testid="admin-skin-delete" className="ml-2 rounded-lg p-1.5 align-middle text-muted hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-500/10"><Trash2 className="h-4 w-4" /></button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  )
}
