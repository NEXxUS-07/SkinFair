import { useLiveEvent } from '../utils/live'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowDown, ArrowUp, ArrowUpDown, Bookmark, Camera, ChevronLeft, ChevronRight, Download, FileText, History as HistoryIcon, Loader2, MessageCircle, Search, Trash2, X } from 'lucide-react'
import PredictionDrawer from '../components/PredictionDrawer'
import AnalysisActions from '../components/AnalysisActions'
import { Button, Card, ClassBadge, EmptyState, ErrorAlert, PageHeader, Progress, RiskBadge, Segmented, Skeleton } from '../components/ui'
import { useToast } from '../context/ToastContext'
import { useAuth } from '../context/AuthContext'
import useAsync from '../hooks/useAsync'
import { EmberSummary } from '../components/EmberKit'
import { errorMessage, historyApi, mediaUrl, skinApi } from '../utils/api'
import { skinLabel } from '../utils/conditions'
import { CLASS_META, CLASSES, fmtDate, pct } from '../utils/classes'

function useDebounced(v, ms = 350) {
  const [d, setD] = useState(v)
  useEffect(() => { const t = setTimeout(() => setD(v), ms); return () => clearTimeout(t) }, [v, ms])
  return d
}

const COLS = [
  { key: null, label: 'Lesion' },
  { key: null, label: 'Patient' },
  { key: 'predicted_class', label: 'Prediction' },
  { key: null, label: 'Risk' },
  { key: 'confidence', label: 'Confidence' },
  { key: 'created_at', label: 'Date' },
]

export default function History() {
  const [search, setSearch] = useState('')
  const [cls, setCls] = useState('')
  const [risk, setRisk] = useState('')
  const [savedOnly, setSavedOnly] = useState(false)
  const [sort, setSort] = useState({ by: 'created_at', order: 'desc' })
  const [page, setPage] = useState(1)
  const [sel, setSel] = useState(null)
  const [exporting, setExporting] = useState(false)
  const toast = useToast()
  const { user } = useAuth()
  const q = useDebounced(search)
  // 9.13: admins and the super admin see every patient's analyses here (All patients), or switch to their own
  const staffAdmin = ['admin', 'super_admin'].includes(user?.role)
  const [scope, setScope] = useState(() => (staffAdmin ? 'all' : 'mine'))
  const mine = !staffAdmin || scope === 'mine'

  useEffect(() => setPage(1), [q, cls, risk, savedOnly, sort, scope])

  const params = { page, page_size: 12, mine: mine || undefined, search: q || undefined, predicted_class: cls || undefined, risk: risk || undefined, saved_only: savedOnly || undefined, sort_by: sort.by, order: sort.order }
  const { data, loading, error, reload } = useAsync(() => historyApi.list(params), [JSON.stringify(params)])
  useLiveEvent(['prediction.', 'records.'], () => reload())
  // skin-photo analyses (whole-skin photos) live in their own list; they appear here the moment one is saved
  const skin = useAsync(() => skinApi.recent(mine ? 12 : 60, mine ? { mine: true } : {}).catch(() => []), [mine])
  useLiveEvent(['skin.', 'analysis.skin', 'records.'], () => skin.reload())
  // 9.11: only this person's own skin photos here, even when an older server ignores mine=true
  const skinItems = (Array.isArray(skin.data) ? skin.data : []).filter((a) => !mine || !a.owner?.id || !user?.id || a.owner.id === String(user.id))
  const filtered = q || cls || risk || savedOnly

  const toggleSort = (key) => key && setSort((s) => ({ by: key, order: s.by === key && s.order === 'desc' ? 'asc' : 'desc' }))
  const clearFilters = () => { setSearch(''); setCls(''); setRisk(''); setSavedOnly(false) }

  const exportCsv = async () => {
    setExporting(true)
    try {
      const blob = await historyApi.exportCsv({ mine: mine || undefined, search: q || undefined, predicted_class: cls || undefined, saved_only: savedOnly || undefined })
      const url = URL.createObjectURL(blob)
      Object.assign(document.createElement('a'), { href: url, download: `skinfair_history_${new Date().toISOString().slice(0, 10)}.csv` }).click()
      URL.revokeObjectURL(url)
      toast.success('Export ready', 'CSV downloaded')
    } catch (e) { toast.error('Export failed', errorMessage(e)) } finally { setExporting(false) }
  }
  const remove = async (id) => {
    if (!window.confirm('Delete this analysis permanently?')) return
    try { await historyApi.remove(id); toast.success('Analysis deleted'); reload() } catch (e) { toast.error('Delete failed', errorMessage(e)) }
  }
  const removeSkin = async (id) => {
    if (!window.confirm('Delete this skin photo analysis permanently?')) return
    try { await skinApi.remove(id); toast.success('Analysis deleted'); skin.reload() } catch (e) { toast.error('Delete failed', errorMessage(e)) }
  }
  const toggleSaved = async (p) => {
    try { await historyApi.save(p.id, { saved: !p.saved }); reload() } catch (e) { toast.error('Update failed', errorMessage(e)) }
  }

  return (
    <div className="animate-fadein">
      <PageHeader eyebrow="Clinical" title="Patient history" subtitle={mine ? 'Every analysis with its explanation — search by patient ID, filename, notes or class.' : `Every patient's analyses${user?.role === 'super_admin' ? ' across all clinics' : ' in your clinic'}, newest first.`}>
        {staffAdmin && <Segmented value={scope} onChange={setScope} options={[['all', 'All patients'], ['mine', 'Mine']]} data-testid="history-scope" />}
        <Button variant="secondary" onClick={exportCsv} disabled={exporting || !data?.total}>
          {exporting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />} Export CSV
        </Button>
      </PageHeader>
      <EmberSummary caption="Analyses on record" value={data?.total}
        share={data?.items?.length ? data.items.filter((p) => CLASS_META[p.predicted_class]?.risk === 'high').length / data.items.length : 0}
        chips={[['High risk ', data?.items?.filter((p) => CLASS_META[p.predicted_class]?.risk === 'high').length, 'bg-red-500'], ['Medium ', data?.items?.filter((p) => CLASS_META[p.predicted_class]?.risk === 'medium').length, 'bg-amber-400'], ['Low ', data?.items?.filter((p) => CLASS_META[p.predicted_class]?.risk === 'low').length, 'bg-emerald-400'], ['Skin photos ', skinItems.length]]} />

      <Card className="mb-4 p-3">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search patient ID, filename, notes…" className="input pl-9" />
          </div>
          <select value={cls} onChange={(e) => setCls(e.target.value)} className="input lg:w-56">
            <option value="">All classes</option>
            {CLASSES.map((c) => <option key={c} value={c}>{c} — {CLASS_META[c].name}</option>)}
          </select>
          <Segmented value={risk} onChange={setRisk} options={[['', 'All risk'], ['high', 'High'], ['medium', 'Medium'], ['low', 'Low']]} />
          <label className="inline-flex cursor-pointer items-center gap-2 whitespace-nowrap px-1 text-sm text-ink2">
            <input type="checkbox" checked={savedOnly} onChange={(e) => setSavedOnly(e.target.checked)} className="h-4 w-4 rounded border-line text-brand-600 focus:ring-brand-600" /> Saved only
          </label>
          {filtered && <Button variant="ghost" size="sm" onClick={clearFilters}><X className="h-3.5 w-3.5" /> Clear</Button>}
        </div>
      </Card>

      {error && <div className="mb-4"><ErrorAlert message={error} onRetry={reload} /></div>}

      {skinItems.length > 0 && !filtered && (
        <Card className="mb-4 p-4" data-testid="skin-history">
          <div className="mb-3 flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-sm font-bold text-ink"><Camera className="h-4 w-4 text-accent" /> Skin photo analyses</h2>
            <span className="text-xs text-muted">{skinItems.length} recent</span>
          </div>
          <div className="-mx-1 flex gap-3 overflow-x-auto px-1 pb-1">
            {skinItems.map((a) => (
              <div key={a.id} className="w-60 flex-none rounded-2xl bg-subtle/60 p-2 ring-1 ring-line transition hover:ring-accent/50">
                <Link to={`/skin-analysis/${a.id}`} className="block">
                  {a.image_url ? <img src={mediaUrl(a.image_url)} alt="" loading="lazy" className="h-24 w-full rounded-xl object-cover" /> : <div className="grid h-24 place-items-center rounded-xl bg-surface"><Camera className="h-6 w-6 text-muted" /></div>}
                  <p className="mt-2 truncate text-[13px] font-semibold text-ink">{a.probability != null && a.probability < 0.3 ? 'Not sure: see a doctor' : skinLabel(a.top_condition) || 'Skin photo'}</p>
                  <p className="truncate text-[11px] text-muted">{[a.probability != null && pct(a.probability, 0), a.owner?.name, fmtDate(a.created_at)].filter(Boolean).join(' · ')}</p>
                </Link>
                <AnalysisActions id={a.id} kind="skin" short onDelete={() => removeSkin(a.id)} ownerId={a.owner?.id} ownerName={a.owner?.name} className="mt-2 !gap-1.5"
                  summary={[skinLabel(a.top_condition), a.probability != null && pct(a.probability, 0)].filter(Boolean).join(' · ')} />
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* phone: one card per analysis */}
      <div className="space-y-3 md:hidden">
        {loading && !data && [...Array(4)].map((_, i) => <Skeleton key={i} className="h-24 rounded-3xl" />)}
        {data?.items.map((p) => (
          <div key={p.id} className={`rounded-3xl bg-surface p-3 shadow-card ring-1 ring-black/[.03] dark:ring-line ${loading ? 'opacity-60' : ''}`}>
          <button type="button" onClick={() => setSel(p)} className="flex w-full items-center gap-3 text-left active:scale-[0.99]">
            <img src={mediaUrl(p.image_url)} alt="" loading="lazy" className="h-16 w-16 flex-none rounded-2xl object-cover ring-1 ring-line" />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2"><ClassBadge cls={p.predicted_class} /><RiskBadge risk={p.risk_level || CLASS_META[p.predicted_class].risk} short /></div>
              <p className="mt-1 truncate text-[15px] font-bold text-ink">{p.class_name}</p>
              <p className="truncate text-xs text-muted">{[p.patient_ref, p.lesion_site, fmtDate(p.created_at)].filter(Boolean).join(' · ')}</p>
            </div>
            <div className="flex flex-none flex-col items-end gap-1">
              <span className="text-sm font-bold tabular-nums text-ink">{pct(p.confidence, 0)}</span>
              {p.saved && <Bookmark className="h-4 w-4 fill-current text-accent" />}
            </div>
          </button>
          <AnalysisActions id={p.id} ownerId={p.owner_id} ownerName={p.user_name} onDelete={() => remove(p.id)} className="mt-3" />
          </div>
        ))}
      </div>

      <Card className="mt-3 overflow-hidden md:mt-0">
        <div className="hidden overflow-x-auto md:block">
          <table className="w-full min-w-[860px] text-sm">
            <thead className="bg-subtle/60 text-left text-[11px] uppercase tracking-wide text-muted">
              <tr>
                {COLS.map((c) => (
                  <th key={c.label} className="px-5 py-3 font-medium">
                    {c.key ? (
                      <button onClick={() => toggleSort(c.key)} className="inline-flex items-center gap-1 uppercase hover:text-ink">
                        {c.label}{sort.by === c.key ? (sort.order === 'desc' ? <ArrowDown className="h-3 w-3" /> : <ArrowUp className="h-3 w-3" />) : <ArrowUpDown className="h-3 w-3 opacity-40" />}
                      </button>
                    ) : c.label}
                  </th>
                ))}
                <th className="px-5 py-3 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {loading && !data ? [...Array(6)].map((_, i) => <tr key={i}><td colSpan={7} className="px-5 py-3"><Skeleton className="h-10" /></td></tr>)
                : data?.items.map((p) => (
                  <tr key={p.id} onClick={() => setSel(p)} className={`cursor-pointer transition-colors hover:bg-subtle/60 ${loading ? 'opacity-60' : ''}`}>
                    <td className="px-5 py-2.5">
                      <div className="flex items-center gap-3">
                        <img src={mediaUrl(p.image_url)} alt="" loading="lazy" className="h-10 w-10 rounded-lg object-cover ring-1 ring-line" />
                        <div className="min-w-0"><p className="max-w-[160px] truncate font-medium text-ink">{p.original_filename}</p>{p.notes && <p className="max-w-[160px] truncate text-xs text-muted">{p.notes}</p>}</div>
                      </div>
                    </td>
                    <td className="px-5 py-2.5">{p.patient_ref ? <div><Link to={`/timeline?patient=${encodeURIComponent(p.patient_ref)}`} onClick={(e) => e.stopPropagation()} className="font-medium text-accent hover:underline">{p.patient_ref}</Link><p className="text-xs capitalize text-muted">{[p.patient_age && `${p.patient_age} y`, p.patient_sex, p.lesion_site].filter(Boolean).join(' · ')}</p></div> : <span className="text-muted">—</span>}</td>
                    <td className="px-5 py-2.5"><div className="flex flex-col gap-1"><ClassBadge cls={p.predicted_class} /><span className="text-xs text-muted">{p.class_name}</span></div></td>
                    <td className="px-5 py-2.5"><RiskBadge risk={p.risk_level || CLASS_META[p.predicted_class].risk} short /></td>
                    <td className="px-5 py-2.5"><div className="flex items-center gap-2"><Progress value={p.confidence} color={CLASS_META[p.predicted_class].color} className="h-1.5 w-14" /><span className="tabular-nums text-ink">{pct(p.confidence)}</span></div></td>
                    <td className="px-5 py-2.5 text-muted">{fmtDate(p.created_at)}{p.user_name && <span className="block text-xs">{p.user_name}</span>}</td>
                    <td className="px-5 py-2.5" onClick={(e) => e.stopPropagation()}>
                      <div className="flex justify-end gap-0.5">
                        <button onClick={() => toggleSaved(p)} title={p.saved ? 'Unsave' : 'Save'} className={`rounded-lg p-2 hover:bg-subtle ${p.saved ? 'text-accent' : 'text-muted'}`}><Bookmark className={`h-4 w-4 ${p.saved ? 'fill-current' : ''}`} /></button>
                        <Link to={`/report/${p.id}`} target="_blank" title="Clinical report" className="rounded-lg p-2 text-muted hover:bg-subtle hover:text-accent"><FileText className="h-4 w-4" /></Link>
                        <button onClick={() => setSel({ ...p, _message: true })} title="Message about this analysis" className="rounded-lg p-2 text-muted hover:bg-subtle hover:text-accent"><MessageCircle className="h-4 w-4" /></button>
                        <button onClick={() => remove(p.id)} title="Delete" className="rounded-lg p-2 text-muted hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-500/10"><Trash2 className="h-4 w-4" /></button>
                      </div>
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
        {data && data.total === 0 && (
          <EmptyState icon={HistoryIcon} title="No analyses found" text={filtered ? 'Try clearing the filters.' : 'Analyses you run will be listed here.'}
            action={filtered ? <Button variant="secondary" onClick={clearFilters}>Clear filters</Button> : <Link to="/predict"><Button>Analyze an image</Button></Link>} />
        )}
        {data && data.total > 0 && (
          <div className="flex items-center justify-between px-5 py-3 text-sm text-muted md:border-t md:border-line">
            <span>Showing <span className="font-medium text-ink">{(data.page - 1) * data.page_size + 1}–{Math.min(data.page * data.page_size, data.total)}</span> of <span className="font-medium text-ink">{data.total}</span></span>
            <div className="flex items-center gap-1">
              <Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)} aria-label="Previous page"><ChevronLeft className="h-4 w-4" /></Button>
              <span className="px-2 tabular-nums">{data.page} / {data.pages}</span>
              <Button variant="secondary" size="sm" disabled={page >= data.pages} onClick={() => setPage(page + 1)} aria-label="Next page"><ChevronRight className="h-4 w-4" /></Button>
            </div>
          </div>
        )}
      </Card>
      <PredictionDrawer item={sel} onClose={() => setSel(null)} />
    </div>
  )
}
