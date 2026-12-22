import { Suspense, lazy, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Link2, MapPin, Plus, Trash2, TrendingDown, TrendingUp, Minus, X } from 'lucide-react'
import { Button, Card, EmptyState, ErrorAlert, PageHeader, RiskBadge, Skeleton } from '../components/ui'
import { FIGURE_SPOTS } from '../components/Body3D'
import { useAuth } from '../context/AuthContext'
import { useToast } from '../context/ToastContext'
import useAsync from '../hooks/useAsync'
import { errorMessage, historyApi, mediaUrl, moleApi } from '../utils/api'
import { fmtDate } from '../utils/classes'

const Body3D = lazy(() => import('../components/Body3D'))
const SITES = Object.keys(FIGURE_SPOTS)
/** The body area nearest to a tapped 3D point. */
export const nearestSite = (pos) => {
  let best = null, d = Infinity
  for (const [site, pts] of Object.entries(FIGURE_SPOTS)) for (const q of pts) {
    const k = (q[0] - pos[0]) ** 2 + (q[1] - pos[1]) ** 2 + ((q[2] - pos[2]) * 0.5) ** 2
    if (k < d) { d = k; best = site }
  }
  return best
}
const TREND = { worse: [TrendingUp, 'text-rose-600', 'Higher risk than last time'], better: [TrendingDown, 'text-emerald-600', 'Lower risk than last time'], same: [Minus, 'text-muted', 'Same as last time'] }

/** 9.10 mole map: pin each mole on the 3D body and follow it over time. Every pin keeps its own analyses. */
export default function Moles() {
  const toast = useToast()
  const { user } = useAuth() || {}
  const staff = ['clinician', 'admin', 'super_admin'].includes(user?.role)
  const [patient, setPatient] = useState('')
  const [who, setWho] = useState('')            // the patient whose body is shown ('' = my own)
  const people = useAsync(() => (staff ? historyApi.patients() : Promise.resolve([])), [staff])
  const { data: pins, loading, error, reload, setData } = useAsync(() => moleApi.list(who || undefined), [who])
  const [placing, setPlacing] = useState(false)
  const [draft, setDraft] = useState(null)        // { pos, label, site }
  const [sel, setSel] = useState(null)
  const [detail, setDetail] = useState(null)
  const [linkOpen, setLinkOpen] = useState(false)
  const recent = useAsync(() => (linkOpen || draft ? historyApi.list(who ? { search: who, page_size: 30 } : { mine: true, page_size: 30 }) : Promise.resolve(null)), [linkOpen, !!draft, who])

  const open = async (id) => {
    setSel(id); setDetail(null); setLinkOpen(false)
    try { setDetail(await moleApi.get(id)) } catch (e) { toast.error(errorMessage(e)) }
  }
  const save = async () => {
    try {
      const m = await moleApi.create({ patient_ref: who || null, label: draft.label.trim() || 'Mole', site: draft.site || null, pos: draft.pos, prediction_id: draft.prediction_id || null })
      setDraft(null); setData([...(pins || []), m]); setDetail(m); setSel(m.id)
      toast.success('Mole pinned')
    } catch (e) { toast.error(errorMessage(e)) }
  }
  const patch = async (body) => {
    try { const m = await moleApi.update(sel, body); setDetail(m); reload() } catch (e) { toast.error(errorMessage(e)) }
  }
  const remove = async () => {
    if (!window.confirm(`Remove the pin "${detail.label}"? Its analyses are kept.`)) return
    try { await moleApi.remove(sel); setSel(null); setDetail(null); reload() } catch (e) { toast.error(errorMessage(e)) }
  }
  const choices = useMemo(() => (recent.data?.items || []).filter((p) => !detail?.history?.some((h) => h.id === p.id)), [recent.data, detail])

  return (
    <div className="space-y-5">
      <PageHeader eyebrow="Lesion tracking" title="Mole map" subtitle="Pin each mole on the 3D body. Every pin keeps its own photos and results, so you can see if it changes.">
        <Button onClick={() => { setPlacing((v) => !v); setDraft(null) }} data-testid="mole-add" variant={placing ? 'secondary' : 'primary'}>
          {placing ? <><X className="h-4 w-4" /> Cancel</> : <><Plus className="h-4 w-4" /> Pin a mole</>}
        </Button>
      </PageHeader>
      {staff && (
        <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); setWho(patient.trim()); setSel(null); setDetail(null) }}>
          <label className="text-xs font-semibold text-muted">Whose body
            <input className="input mt-1 w-64" list="mole-patients" value={patient} onChange={(e) => setPatient(e.target.value)}
              placeholder="Patient ID (empty = your own)" data-testid="mole-patient" /></label>
          <datalist id="mole-patients">{(people.data || []).map((p) => <option key={p.patient_ref} value={p.patient_ref} />)}</datalist>
          <Button type="submit" variant="secondary" size="sm">Show</Button>
          <span className="pb-2 text-xs text-muted">{who ? `Showing patient ${who}` : 'Showing your own body'}</span>
        </form>
      )}
      {error && <ErrorAlert message={errorMessage(error)} onRetry={reload} />}
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_360px]">
        <Card className="p-3">
          <Suspense fallback={<Skeleton className="h-[520px] w-full rounded-[28px]" />}>
            <Body3D pins={pins || []} placing={placing} selectedPin={sel} onPin={open} onClearPin={() => { setSel(null); setDetail(null) }} startLayer="avatar"
              onPlace={(pos) => { setPlacing(false); setDraft({ pos, label: '', site: nearestSite(pos) || '' }) }} />
          </Suspense>
          <p className="mt-2 px-2 text-xs text-muted">No 3D on this device? Use “Pin a mole” and choose the body area instead.</p>
        </Card>
        <div className="space-y-4">
          {(draft || placing) && (
            <Card className="p-4" data-testid="mole-draft">
              <p className="text-sm font-bold text-ink">New pin</p>
              {!draft ? <p className="mt-1 text-sm text-muted">Tap the body where the mole is, or choose an area:</p> : <p className="mt-1 text-xs text-emerald-600">Point chosen on the body.</p>}
              <label className="mt-3 block text-xs font-semibold text-muted">Body area
                <select className="input mt-1" value={draft?.site || ''} data-testid="mole-site"
                  onChange={(e) => { const s = e.target.value; setPlacing(false); setDraft((d) => ({ label: '', ...d, site: s, pos: d?.pos || FIGURE_SPOTS[s]?.[0] })) }}>
                  <option value="">—</option>
                  {SITES.map((s) => <option key={s} value={s} className="capitalize">{s}</option>)}
                </select>
              </label>
              {draft && <>
                <label className="mt-3 block text-xs font-semibold text-muted">Name
                  <input className="input mt-1" maxLength={80} value={draft.label} placeholder="e.g. Mole under left shoulder" data-testid="mole-label"
                    onChange={(e) => setDraft({ ...draft, label: e.target.value })} /></label>
                <label className="mt-3 block text-xs font-semibold text-muted">Link an analysis (optional)
                  <select className="input mt-1" value={draft.prediction_id || ''} onChange={(e) => setDraft({ ...draft, prediction_id: e.target.value })}>
                    <option value="">None yet</option>
                    {(recent.data?.items || []).map((p) => <option key={p.id} value={p.id}>{fmtDate(p.created_at)} · {p.class_name || p.predicted_class}</option>)}
                  </select></label>
                <div className="mt-4 flex gap-2"><Button onClick={save} disabled={!draft.pos} data-testid="mole-save">Save pin</Button>
                  <Button variant="secondary" onClick={() => setDraft(null)}>Cancel</Button></div>
              </>}
            </Card>
          )}
          {detail ? (
            <Card className="p-4" data-testid="mole-detail">
              <div className="flex items-start justify-between gap-2">
                <div><p className="text-lg font-extrabold text-ink">{detail.label}</p>
                  <p className="text-xs capitalize text-muted">{detail.site || 'body'} · pinned {fmtDate(detail.created_at)}</p></div>
                <button onClick={() => { setSel(null); setDetail(null) }} aria-label="Close" className="rounded-full p-1 text-muted hover:bg-subtle"><X className="h-4 w-4" /></button>
              </div>
              {detail.trend && (() => { const [I, c, t] = TREND[detail.trend]; return <p className={`mt-2 flex items-center gap-1.5 text-sm font-semibold ${c}`}><I className="h-4 w-4" />{t}</p> })()}
              <ol className="mt-3 space-y-2">
                {(detail.history || []).map((h) => (
                  <li key={h.id}><Link to={`/report/${h.id}`} className="flex items-center gap-3 rounded-2xl p-2 ring-1 ring-line hover:bg-subtle">
                    <img src={mediaUrl(h.image_url)} alt="" className="h-12 w-12 rounded-xl object-cover" />
                    <div className="min-w-0 flex-1"><p className="truncate text-sm font-semibold text-ink">{h.name}</p><p className="text-xs text-muted">{fmtDate(h.created_at)} · {Math.round(h.confidence * 100)}%</p></div>
                    <RiskBadge risk={h.risk} short /></Link></li>
                ))}
              </ol>
              {!detail.history?.length && <p className="mt-3 text-sm text-muted">No photos yet. Take one with New analysis, then link it here.</p>}
              {linkOpen ? (
                <select className="input mt-3" defaultValue="" data-testid="mole-link-select" onChange={(e) => { if (e.target.value) { patch({ link: e.target.value }); setLinkOpen(false) } }}>
                  <option value="">Choose an analysis…</option>
                  {choices.map((p) => <option key={p.id} value={p.id}>{fmtDate(p.created_at)} · {p.class_name || p.predicted_class}</option>)}
                </select>
              ) : null}
              <div className="mt-4 flex flex-wrap gap-2">
                <Button size="sm" variant="secondary" onClick={() => setLinkOpen((v) => !v)} data-testid="mole-link"><Link2 className="h-4 w-4" /> Link analysis</Button>
                <Link to="/predict" className="inline-flex items-center gap-1.5 rounded-full bg-subtle px-3 py-1.5 text-sm font-semibold text-ink ring-1 ring-line">New photo</Link>
                <Button size="sm" variant="secondary" onClick={remove} data-testid="mole-delete"><Trash2 className="h-4 w-4" /> Remove</Button>
              </div>
            </Card>
          ) : loading ? <Skeleton className="h-40 w-full" /> : !pins?.length && !draft && !placing ? (
            <EmptyState icon={MapPin} title="No moles pinned yet" text="Press “Pin a mole”, then tap the body where it is." />
          ) : (
            <Card className="p-2">
              <ul>{(pins || []).map((m) => (
                <li key={m.id}><button onClick={() => open(m.id)} className="flex w-full items-center gap-3 rounded-2xl p-2 text-left hover:bg-subtle" data-testid="mole-row">
                  <span className="h-3 w-3 flex-none rounded-full" style={{ background: { high: '#e11d48', medium: '#eab308', low: '#10b981' }[m.risk] || '#38bdf8' }} />
                  <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold text-ink">{m.label}</span>
                    <span className="block text-xs capitalize text-muted">{m.site || 'body'} · {m.count} photo{m.count === 1 ? '' : 's'}</span></span>
                  {m.risk && <RiskBadge risk={m.risk} short />}
                </button></li>
              ))}</ul>
            </Card>
          )}
        </div>
      </div>
    </div>
  )
}
