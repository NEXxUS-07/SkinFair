import { useLiveEvent } from '../utils/live'
import { useEffect, useState } from 'react'
import { AlertTriangle, ClipboardCheck, Download, Gauge, PenLine, Stethoscope, Users } from 'lucide-react'
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { ReviewPanel } from '../components/CaseTools'
import PredictionDrawer from '../components/PredictionDrawer'
import SwipeReview from '../components/SwipeReview'
import { Button, Card, CardHeader, ClassBadge, EmptyState, ErrorAlert, PageHeader, RiskBadge, Segmented, Skeleton, Tabs } from '../components/ui'
import useAsync from '../hooks/useAsync'
import { errorMessage, mediaUrl, reviewApi } from '../utils/api'
import { useToast } from '../context/ToastContext'
import { useAuth } from '../context/AuthContext'
import { CLASS_META, fmtDate } from '../utils/classes'
import { parseTime } from '../utils/clock'
import QuickReplies from '../components/QuickReplies'

const waitH = (p) => (Date.now() - parseTime(p.created_at).getTime()) / 3600e3
const waitText = (p) => { const h = waitH(p); return h < 1 ? `${Math.max(1, Math.round(h * 60))} min` : h < 48 ? `${Math.round(h)} h` : `${Math.round(h / 24)} days` }
const pct = (v) => (v == null ? '—' : `${Math.round(v * 100)}%`)

function Queue() {
  const [status, setStatus] = useState('pending')
  const [risk, setRisk] = useState('')
  const [open, setOpen] = useState(null)
  const [mine, setMine] = useState(false)
  const [docs, setDocs] = useState([])
  const { can } = useAuth()
  const [cards, setCards] = useState(() => can('swipe_review'))        // phones: swipe through the pending cases one card at a time
  const swipe = cards && status === 'pending'
  const toast = useToast()
  useEffect(() => { reviewApi.reviewers().then(setDocs).catch(() => setDocs([])) }, [])
  const { data, loading, error, reload } = useAsync(() => reviewApi.queue({ status, risk: risk || undefined, mine: mine || undefined, page_size: 50 }), [status, risk, mine])
  const assign = async (id, uid) => {
    try { const r = await reviewApi.assign(id, uid || null); toast.success(r.assignee ? `Assigned to ${r.assignee}` : 'Unassigned'); reload() } catch (e) { toast.error('Not assigned', errorMessage(e)) }
  }
  useLiveEvent(['prediction.'], () => reload())
  const c = data?.counts || {}
  return (
    <Card>
      <CardHeader icon={ClipboardCheck} title="Review queue" subtitle="High-risk results first. Reviewing tells you how the model performs on your own patients."
        action={<div className="flex flex-wrap gap-2">
          <Segmented value={status} onChange={setStatus} options={[['pending', `To review ${c.pending || 0}`], ['confirmed', `Confirmed ${c.confirmed || 0}`], ['corrected', `Corrected ${c.corrected || 0}`], ['inconclusive', `Inconclusive ${c.inconclusive || 0}`]]} />
          <Segmented value={risk} onChange={setRisk} options={[['', 'All'], ['high', 'High'], ['medium', 'Medium'], ['low', 'Low']]} />
          <Segmented value={mine ? 'mine' : 'all'} onChange={(v) => setMine(v === 'mine')} options={[['all', 'All cases'], ['mine', 'Assigned to me']]} /></div>} />
      {status === 'pending' && data?.items?.length > 0 && (
        <div className="mx-5 mt-4 flex flex-wrap gap-2 text-[12.5px] font-bold" data-testid="queue-summary">
          <span className="rounded-full bg-red-600/10 px-3 py-1 text-red-700 dark:text-red-300">{data.items.filter((i) => i.risk_level === 'high').length} high risk</span>
          <span className="rounded-full bg-amber-500/15 px-3 py-1 text-amber-800 dark:text-amber-300">{data.items.filter((i) => i.not_sure).length} AI not sure</span>
          <span className="rounded-full bg-subtle px-3 py-1 text-ink2">oldest waiting {waitText(data.items.reduce((a, b) => (waitH(a) > waitH(b) ? a : b)))}</span>
        </div>
      )}
      {status === 'pending' && !cards && <button type="button" onClick={() => setCards(true)} className="mx-5 mt-4 inline-flex items-center gap-1 rounded-full bg-accent-soft px-3 py-1.5 text-xs font-semibold text-accent md:hidden">Swipe through cases</button>}
      {error && <div className="p-5"><ErrorAlert message={error} onRetry={reload} /></div>}
      {swipe && data && (
        <div className="md:hidden">
          <SwipeReview items={data.items.filter((i) => !i.review_status || i.review_status === 'pending')} onOpen={setOpen} onDone={() => setTimeout(reload, 400)} />
          <button type="button" onClick={() => setCards(false)} className="mx-auto mb-4 block text-xs font-semibold text-accent">Show as a list</button>
        </div>
      )}
      {loading ? <div className={`p-5 ${swipe && data ? 'hidden md:block' : ''}`}><Skeleton className="h-64" /></div> : !data?.items.length ? <div className={swipe ? 'hidden md:block' : ''}><EmptyState icon={ClipboardCheck} title={status === 'pending' ? 'Nothing waiting for review' : 'No analyses here yet'} /></div> : (
        <ul className={`divide-y divide-line ${swipe ? 'hidden md:block' : ''}`}>
          {data.items.map((p) => (
            <li key={p.id} className="grid gap-4 p-5 md:grid-cols-[96px_minmax(0,1fr)_minmax(0,1.3fr)]">
              <button onClick={() => setOpen(p)} className="h-24 w-24 overflow-hidden rounded-2xl bg-subtle ring-1 ring-line" aria-label="Open analysis"><img src={mediaUrl(p.image_url)} alt="" className="h-full w-full object-cover" loading="lazy" /></button>
              <div className="min-w-0 space-y-1.5 text-sm">
                <div className="flex flex-wrap items-center gap-1.5"><ClassBadge cls={p.predicted_class} /><RiskBadge risk={p.risk_level} short />{p.not_sure && <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-bold text-amber-700">AI not sure</span>}{status === 'pending' && p.priority >= 0.5 && <span className="rounded-full bg-red-500/15 px-2 py-0.5 text-[11px] font-bold text-red-600" title="Chance of a skin cancer, by the AI">Urgent</span>}</div>
                <p className="text-ink">{CLASS_META[p.predicted_class]?.full} · <b>{pct(p.confidence)}</b></p>
                <p className="text-xs text-muted">{p.patient_ref || 'No patient ref'} · {p.lesion_site || 'site not set'} · {fmtDate(p.created_at)}</p>
                <p className="text-xs text-muted">By {p.user_name || 'deleted user'}{status === 'pending' && <> · <b className={waitH(p) >= 48 ? 'text-red-600 dark:text-red-400' : 'text-ink2'}>waiting {waitText(p)}</b></>}</p>
                <label className="flex items-center gap-2 pt-1 text-xs"><span className="font-semibold text-ink2">Doctor</span>
                  <select className="input h-9 min-h-0 py-1 text-xs" value={p.assigned_to || ''} onChange={(e) => assign(p.id, e.target.value)} aria-label="Assign to a doctor">
                    <option value="">Not assigned</option>{docs.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                  </select></label>
                <button type="button" onClick={() => setOpen(p)} className="inline-flex items-center gap-1 text-xs font-semibold text-accent hover:underline"><PenLine className="h-3.5 w-3.5" /> Open, mark the photo</button>
              </div>
              <div className="min-w-0 space-y-3">
                {status === 'pending' && <QuickReplies id={p.id} onDone={() => setTimeout(reload, 300)} />}
                <ReviewPanel predictionId={p.id} predicted={p.predicted_class} onChange={() => setTimeout(reload, 400)} />
              </div>
            </li>
          ))}
        </ul>
      )}
      {open && <PredictionDrawer item={open} onClose={() => setOpen(null)} />}
    </Card>
  )
}

export const SKIN_TYPES = [[1, 'I', '#F6E3D4'], [2, 'II', '#EBCBB1'], [3, 'III', '#D6A882'], [4, 'IV', '#B07A52'], [5, 'V', '#7C4E31'], [6, 'VI', '#4A2C1C']]

/** Does the AI work equally well on every skin tone? Agreement with doctors on this clinic's reviewed cases. */
function SkinToneFairness() {
  const { data: f } = useAsync(() => reviewApi.fairness().catch(() => null), [])
  if (!f) return null
  return (
    <Card>
      <CardHeader icon={Users} title="Fairness across skin tones" subtitle={`Doctor agreement with the AI per Fitzpatrick skin type · ${f.reviewed} reviewed case(s)`} />
      <div className="space-y-4 p-5">
        {f.warnings.length > 0
          ? f.warnings.map((w) => <p key={w} className="flex items-start gap-2 rounded-2xl bg-red-50 px-4 py-3 text-sm font-medium text-red-800 dark:bg-red-500/10 dark:text-red-200"><AlertTriangle className="mt-0.5 h-4 w-4 flex-none" /> {w}</p>)
          : <p className="rounded-2xl bg-accent-soft px-4 py-3 text-sm text-accent">{f.reviewed ? 'No skin type is doing noticeably worse so far.' : 'Review some cases to start the check.'} A type is checked once it has {f.min_cases} reviewed cases.</p>}
        <div className="grid grid-cols-3 gap-3 sm:grid-cols-6">
          {f.groups.map((g) => {
            const sw = SKIN_TYPES[g.skin_type - 1][2]
            return (
              <div key={g.skin_type} className={`rounded-2xl p-3 ring-1 ${g.flag ? 'ring-red-400' : 'ring-line'}`}>
                <div className="flex items-center gap-2"><span className="h-5 w-5 rounded-full ring-1 ring-black/10" style={{ background: sw }} /><span className="text-sm font-bold text-ink">Type {SKIN_TYPES[g.skin_type - 1][1]}</span></div>
                <p className="mt-2 text-xl font-bold tabular-nums text-ink">{g.agreement == null ? '–' : pct(g.agreement)}</p>
                <p className="text-[11px] text-muted">{g.reviewed} reviewed{g.enough_cases ? '' : ' · too few'}</p>
                {g.high_risk > 0 && <p className="text-[11px] text-muted">{g.missed_high_risk}/{g.high_risk} high-risk missed</p>}
              </div>
            )
          })}
        </div>
        <p className="text-xs text-muted">{f.note}</p>
      </div>
    </Card>
  )
}

function Performance() {
  const [biopsy, setBiopsy] = useState(false)
  const [exporting, setExporting] = useState(false)
  const { data: d, loading, error, reload } = useAsync(() => reviewApi.performance(biopsy ? 'histopathology' : undefined), [biopsy])
  const bar = (
    <Card className="flex flex-wrap items-center justify-between gap-3 p-4">
      <Segmented value={biopsy ? 'biopsy' : 'all'} onChange={(v) => setBiopsy(v === 'biopsy')} options={[['all', 'All reviews'], ['biopsy', 'Biopsy-confirmed only']]} />
      <Button size="sm" variant="secondary" disabled={exporting} onClick={async () => {
        setExporting(true)
        try {
          const blob = await reviewApi.trainingExport(biopsy ? 'histopathology' : 'all')
          const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `skinfair-training-${biopsy ? 'biopsy' : 'reviewed'}.csv`; a.click()
          setTimeout(() => URL.revokeObjectURL(a.href), 2000)
        } catch { /* the error toast comes from the api layer */ } finally { setExporting(false) }
      }}><Download className="h-4 w-4" /> Export training data</Button>
    </Card>
  )
  if (loading) return <div className="space-y-6">{bar}<Skeleton className="h-96" /></div>
  if (error) return <ErrorAlert message={error} onRetry={reload} />
  if (!d.reviewed) return <div className="space-y-6">{bar}<Card><EmptyState icon={Gauge} title={biopsy ? 'No biopsy-confirmed reviews yet' : 'No reviewed analyses yet'} text={biopsy ? 'When you review a case, choose “Histopathology (biopsy)” as the source once the lab result is back.' : 'Confirm or correct some results in the review queue to see how the model performs on your patients.'} /></Card></div>
  const max = Math.max(1, ...d.classes.flatMap((t) => d.classes.map((p) => d.confusion[t][p])))
  return (
    <div className="space-y-6">
      {bar}
      <SkinToneFairness />
      <div className="grid gap-4 sm:grid-cols-4">
        {[['Reviewed analyses', d.reviewed, `${d.counts.pending || 0} still to review`],
          ['Agreement with doctors', pct(d.agreement), 'model result = review'],
          ['Balanced accuracy', pct(d.balanced_accuracy), 'average per-class recall'],
          ['High-risk sensitivity', pct(d.high_risk_sensitivity), `${d.missed_high_risk} high-risk case(s) called low/medium`]].map(([l, v, t]) => (
          <Card key={l} className="p-4"><p className="text-xs text-muted">{l}</p><p className="mt-1 text-2xl font-bold tabular-nums text-ink">{v}</p><p className="text-xs text-muted">{t}</p></Card>
        ))}
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader icon={Gauge} title="Agreement by month" />
          <div className="h-64 p-4">
            <ResponsiveContainer><LineChart data={d.by_month}><CartesianGrid strokeDasharray="3 3" stroke="currentColor" opacity={0.1} />
              <XAxis dataKey="month" fontSize={11} /><YAxis domain={[0, 1]} tickFormatter={pct} fontSize={11} />
              <Tooltip formatter={(v, k) => (k === 'agreement' ? pct(v) : v)} /><Line type="monotone" dataKey="agreement" stroke="#1E9E57" strokeWidth={2} dot /></LineChart></ResponsiveContainer>
          </div>
        </Card>
        <Card>
          <CardHeader icon={Gauge} title="Per class" subtitle="Recall: of the lesions doctors confirmed as this class, how many the model found" />
          <table className="w-full text-sm"><thead className="bg-subtle/60 text-left text-[11px] uppercase tracking-wide text-muted"><tr><th className="px-5 py-2">Class</th><th className="px-5 py-2 text-right">Cases</th><th className="px-5 py-2 text-right">Recall</th><th className="px-5 py-2 text-right">Precision</th></tr></thead>
            <tbody className="divide-y divide-line">{d.per_class.map((c) => <tr key={c.class}><td className="px-5 py-2"><ClassBadge cls={c.class} /></td><td className="px-5 py-2 text-right tabular-nums">{c.support}</td><td className="px-5 py-2 text-right tabular-nums">{pct(c.recall)}</td><td className="px-5 py-2 text-right tabular-nums">{pct(c.precision)}</td></tr>)}</tbody></table>
        </Card>
      </div>
      <Card>
        <CardHeader icon={Gauge} title="Confusion matrix" subtitle="Rows: doctor's diagnosis · columns: model result" />
        <div className="overflow-x-auto p-5">
          <table className="mx-auto text-xs"><thead><tr><th />{d.classes.map((c) => <th key={c} className="px-2 py-1 font-semibold uppercase text-muted">{c}</th>)}</tr></thead>
            <tbody>{d.classes.map((t) => <tr key={t}><th className="px-2 py-1 text-right font-semibold uppercase text-muted">{t}</th>
              {d.classes.map((p) => { const v = d.confusion[t][p]; return <td key={p} className="h-10 w-12 text-center tabular-nums" style={{ background: v ? `rgba(${t === p ? '30,158,87' : '220,38,38'},${0.12 + 0.6 * (v / max)})` : undefined }}>{v || ''}</td> })}</tr>)}</tbody></table>
        </div>
      </Card>
      <p className="text-xs text-muted">{d.note} How diagnoses were established: {Object.entries(d.by_source).map(([k, v]) => `${k} ${v}`).join(' · ')}.</p>
    </div>
  )
}

export default function Reviews() {
  const [tab, setTab] = useState('queue')
  return (
    <div className="animate-fadein space-y-6">
      <PageHeader eyebrow="Clinical" title="Doctor review" subtitle="Confirm or correct the model's results. The performance tab shows how the model does on your own patients." />
      <Tabs tabs={[['queue', 'Review queue', Stethoscope], ['performance', 'Performance', Gauge]]} value={tab} onChange={setTab} />
      {tab === 'queue' ? <Queue /> : <Performance />}
    </div>
  )
}
