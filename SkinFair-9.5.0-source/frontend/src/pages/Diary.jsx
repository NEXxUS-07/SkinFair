import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { BookHeart, MapPin, Plus, Trash2 } from 'lucide-react'
import { Button, Card, EmptyState, ErrorAlert, PageHeader, Skeleton } from '../components/ui'
import { useToast } from '../context/ToastContext'
import useAsync from '../hooks/useAsync'
import { diaryApi, errorMessage, moleApi } from '../utils/api'

const SYMPTOMS = ['itching', 'pain', 'bleeding', 'redness', 'swelling', 'dryness', 'flaking', 'oozing', 'burning', 'growing', 'colour change']
const today = () => new Date().toISOString().slice(0, 10)
const level = (v) => (v >= 7 ? 'bg-red-500' : v >= 4 ? 'bg-amber-400' : v > 0 ? 'bg-emerald-400' : 'bg-line')

/** 9.11 skin diary: how the skin felt and what was used, day by day; a small chart shows itch and pain over time. */
export default function Diary() {
  const toast = useToast()
  const list = useAsync(() => diaryApi.list(), [])
  const pins = useAsync(() => moleApi.list().catch(() => []), [])
  const blank = { day: today(), itch: 0, pain: 0, symptoms: [], treatments: '', note: '', pin_id: '' }
  const [f, setF] = useState(blank)
  const [busy, setBusy] = useState(false)
  const rows = Array.isArray(list.data) ? list.data : []
  const chart = useMemo(() => [...rows].reverse().slice(-30), [rows])

  const save = async (e) => {
    e.preventDefault()
    setBusy(true)
    try {
      await diaryApi.add({ ...f, day: new Date(`${f.day}T12:00:00`).toISOString(), pin_id: f.pin_id || undefined,
        treatments: f.treatments || undefined, note: f.note || undefined })
      toast.success('Saved in your diary'); setF(blank); list.reload()
    } catch (err) { toast.error('Not saved', errorMessage(err)) } finally { setBusy(false) }
  }
  const remove = async (id) => {
    if (!window.confirm('Delete this diary entry?')) return
    try { await diaryApi.remove(id); list.reload() } catch (err) { toast.error('Not deleted', errorMessage(err)) }
  }
  const toggle = (s) => setF((x) => ({ ...x, symptoms: x.symptoms.includes(s) ? x.symptoms.filter((y) => y !== s) : [...x.symptoms, s] }))
  const field = 'w-full rounded-xl border border-line bg-surface px-3 py-2 text-sm text-ink outline-none focus:border-brand-600'

  return (
    <div className="space-y-5">
      <PageHeader eyebrow="Track" title="Skin diary" subtitle="Note itching, pain and what you used. Your doctor sees it next to your photos.">
        <Link to="/timeline"><Button variant="secondary">Timeline</Button></Link>
      </PageHeader>
      <div className="grid gap-5 lg:grid-cols-[minmax(0,420px)_1fr]">
        <Card className="p-5">
          <form onSubmit={save} className="space-y-4" data-testid="diary-form">
            <label className="block text-xs font-semibold text-muted">Day
              <input type="date" max={today()} className={`${field} mt-1`} value={f.day} onChange={(e) => setF({ ...f, day: e.target.value })} required />
            </label>
            {[['itch', 'Itching'], ['pain', 'Pain']].map(([k, label]) => (
              <label key={k} className="block text-xs font-semibold text-muted">{label}: <b className="text-ink">{f[k]}/10</b>
                <input type="range" min="0" max="10" value={f[k]} onChange={(e) => setF({ ...f, [k]: +e.target.value })} className="mt-1 w-full accent-brand-600" aria-label={label} />
              </label>
            ))}
            <div>
              <p className="mb-1.5 text-xs font-semibold text-muted">Symptoms</p>
              <div className="flex flex-wrap gap-1.5">
                {SYMPTOMS.map((s) => (
                  <button key={s} type="button" onClick={() => toggle(s)} className={`rounded-full px-2.5 py-1 text-xs font-semibold capitalize ring-1 ${f.symptoms.includes(s) ? 'bg-brand-600 text-white ring-brand-600' : 'bg-subtle text-ink ring-line'}`}>{s}</button>
                ))}
              </div>
            </div>
            <input className={field} maxLength={300} placeholder="Creams or tablets used (optional)" value={f.treatments} onChange={(e) => setF({ ...f, treatments: e.target.value })} />
            {Array.isArray(pins.data) && pins.data.length > 0 && (
              <select className={field} value={f.pin_id} onChange={(e) => setF({ ...f, pin_id: e.target.value })} aria-label="Which mole">
                <option value="">Whole skin</option>
                {pins.data.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
              </select>
            )}
            <textarea className={field} rows={3} maxLength={1000} placeholder="Notes (optional)" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} />
            <Button type="submit" disabled={busy} className="w-full"><Plus className="h-4 w-4" /> Save today</Button>
          </form>
        </Card>
        <div className="space-y-5">
          {chart.length > 1 && (
            <Card className="p-5" data-testid="diary-chart">
              <p className="mb-3 text-sm font-bold text-ink">Itching and pain, last {chart.length} entries</p>
              <div className="flex h-28 items-end gap-1">
                {chart.map((e) => (
                  <div key={e.id} className="flex flex-1 items-end gap-px" title={`${new Date(e.day).toLocaleDateString()}: itch ${e.itch}, pain ${e.pain}`}>
                    <span className="flex-1 rounded-t bg-amber-400" style={{ height: `${Math.max(4, e.itch * 10)}%` }} />
                    <span className="flex-1 rounded-t bg-red-500" style={{ height: `${Math.max(4, e.pain * 10)}%` }} />
                  </div>
                ))}
              </div>
              <p className="mt-2 flex gap-4 text-[11px] font-semibold text-muted"><span><i className="mr-1 inline-block h-2 w-2 rounded-full bg-amber-400" />Itching</span><span><i className="mr-1 inline-block h-2 w-2 rounded-full bg-red-500" />Pain</span></p>
            </Card>
          )}
          {list.error && <ErrorAlert>{errorMessage(list.error)}</ErrorAlert>}
          {list.loading && !rows.length && <Skeleton className="h-40" />}
          {!list.loading && !rows.length && <EmptyState icon={BookHeart} title="No diary entries yet" message="Add how your skin feels today. Small notes help your doctor see changes." />}
          <ul className="space-y-2.5" data-testid="diary-list">
            {rows.map((e) => (
              <li key={e.id} className="flex items-start gap-3 rounded-2xl bg-surface p-4 ring-1 ring-line">
                <div className="flex flex-none flex-col items-center gap-1 pt-0.5">
                  <span className={`h-2.5 w-2.5 rounded-full ${level(Math.max(e.itch, e.pain))}`} />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-bold text-ink">{new Date(e.day).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}
                    <span className="ml-2 text-xs font-semibold text-muted">Itch {e.itch} · Pain {e.pain}</span></p>
                  {e.symptoms?.length > 0 && <p className="mt-1 text-xs capitalize text-ink2">{e.symptoms.join(', ')}</p>}
                  {e.treatments && <p className="mt-1 text-xs text-muted">Used: {e.treatments}</p>}
                  {e.note && <p className="mt-1 whitespace-pre-wrap text-sm text-ink2">{e.note}</p>}
                  {e.pin_id && <p className="mt-1 inline-flex items-center gap-1 text-[11px] font-semibold text-accent"><MapPin className="h-3 w-3" />{(pins.data || []).find((p) => p.id === e.pin_id)?.label || 'Mole'}</p>}
                </div>
                <button type="button" onClick={() => remove(e.id)} className="icon-btn text-red-600" aria-label="Delete entry"><Trash2 className="h-4 w-4" /></button>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  )
}
