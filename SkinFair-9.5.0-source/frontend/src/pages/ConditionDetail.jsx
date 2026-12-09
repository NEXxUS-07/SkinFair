import { Link, useParams } from 'react-router-dom'
import { ConditionGallery } from '../components/DiseaseImages'
import { AlertTriangle, ArrowLeft, BookOpen, CheckCircle2, ExternalLink, Microscope, Pill, ShieldCheck, Stethoscope, Syringe, Thermometer } from 'lucide-react'
import FindCareCTA from '../components/FindCareCTA'
import ListenButton from '../components/ListenButton'
import { Badge, Card, CardHeader, ErrorAlert, Skeleton } from '../components/ui'
import { useAssistant } from '../context/AssistantContext'
import useAsync from '../hooks/useAsync'
import { conditionsApi } from '../utils/api'
import { URG } from './Library'

const List = ({ items, icon: Icon = CheckCircle2, tone = 'text-accent' }) => (
  <ul className="space-y-2">{items.map((x) => <li key={x} className="flex gap-2.5 text-sm text-ink2"><Icon className={`mt-0.5 h-4 w-4 flex-none ${tone}`} />{x}</li>)}</ul>
)
const KIND = { Procedure: 'accent', Prescription: 'amber', OTC: 'green', 'Self-care': 'neutral' }

export default function ConditionDetail() {
  const { key } = useParams()
  const { setOpen } = useAssistant()
  const { data: c, loading, error, reload } = useAsync(() => conditionsApi.get(key), [key])
  if (loading) return <div className="space-y-4"><Skeleton className="h-10 w-80" /><Skeleton className="h-40" /><Skeleton className="h-72" /></div>
  if (error) return <ErrorAlert message={error} onRetry={reload} />
  const [tone, label] = URG[c.urgency]
  const speech = `${c.name}. ${c.overview} ${c.symptoms.length ? `Common signs: ${c.symptoms.join(', ')}.` : ''} ${c.see_doctor.length ? `See a doctor if: ${c.see_doctor.join('; ')}.` : ''}`

  return (
    <div className="animate-fadein space-y-6">
      <Link to="/library" className="inline-flex items-center gap-1.5 text-sm text-muted hover:text-ink"><ArrowLeft className="h-4 w-4" /> Condition library</Link>
      <Card className="overflow-hidden">
        <div className="h-1.5" style={{ background: tone === 'red' ? '#DC2626' : tone === 'amber' ? '#D97706' : '#16A34A' }} />
        <div className="p-6">
          <p className="text-xs font-semibold uppercase tracking-wider text-accent">{c.group}</p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-ink">{c.name}</h1>
          {c.aka.length > 0 && <p className="mt-0.5 text-sm text-muted">Also called: {c.aka.join(', ')}</p>}
          <div className="mt-3 flex flex-wrap items-center gap-2"><Badge tone={tone}>{label}</Badge>{c.contagious ? <Badge tone="amber">Contagious</Badge> : <Badge>Not contagious</Badge>}</div>
          <p className="mt-4 max-w-3xl leading-relaxed text-ink2">{c.overview}</p>
          <div className="mt-4 flex flex-wrap gap-2">
            <ListenButton text={speech} />
            <button onClick={() => setOpen(true)} className="inline-flex items-center gap-1.5 rounded-lg bg-accent-soft px-3 py-1.5 text-xs font-semibold text-accent">Ask the assistant about this</button>
          </div>
        </div>
      </Card>

      <ConditionGallery slug={c.slug} name={c.name} />

      {c.urgency !== 'low' && <FindCareCTA urgency={c.urgency} reason={c.name} />}

      <div className="grid gap-6 lg:grid-cols-2">
        {c.symptoms.length > 0 && <Card><CardHeader icon={Thermometer} title="Signs & symptoms" /><div className="p-5"><List items={c.symptoms} /></div></Card>}
        {(c.causes.length > 0 || c.risk_factors.length > 0) && (
          <Card><CardHeader icon={Microscope} title="Causes & risk factors" />
            <div className="space-y-4 p-5">{c.causes.length > 0 && <List items={c.causes} />}{c.risk_factors.length > 0 && <div><p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">Risk factors</p><List items={c.risk_factors} tone="text-amber-500" /></div>}</div>
          </Card>
        )}
      </div>

      {c.diagnosis.length > 0 && <Card><CardHeader icon={Stethoscope} title="How it is diagnosed" /><div className="p-5"><List items={c.diagnosis} /></div></Card>}

      {c.treatments.length > 0 && (
        <Card>
          <CardHeader icon={Syringe} title="Treatment options" />
          <div className="grid gap-3 p-5 md:grid-cols-2">
            {c.treatments.map((t) => (
              <div key={t.name} className="rounded-xl border border-line p-4">
                <div className="flex items-start justify-between gap-2"><p className="font-semibold text-ink">{t.name}</p><Badge tone={KIND[t.kind]}>{t.kind}</Badge></div>
                <p className="mt-1 text-sm text-ink2">{t.details}</p>
              </div>
            ))}
          </div>
        </Card>
      )}

      {c.medications.length > 0 && (
        <Card>
          <CardHeader icon={Pill} title="Common medicines" subtitle="OTC = usually available without prescription · Rx = prescription only (doses decided by your doctor)" />
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="bg-subtle/60 text-left text-[11px] uppercase tracking-wide text-muted"><tr><th className="px-5 py-2.5 font-medium">Medicine</th><th className="px-5 py-2.5 font-medium">Type</th><th className="px-5 py-2.5 font-medium">Used for</th><th className="px-5 py-2.5 font-medium">Notes</th></tr></thead>
              <tbody className="divide-y divide-line">
                {c.medications.map((m) => (
                  <tr key={m.name}>
                    <td className="px-5 py-3 font-medium text-ink">{m.name}</td>
                    <td className="px-5 py-3"><Badge tone={m.kind === 'OTC' ? 'green' : 'amber'}>{m.kind === 'OTC' ? 'OTC' : 'Prescription'}</Badge></td>
                    <td className="px-5 py-3 text-ink2">{m.use}</td>
                    <td className="px-5 py-3 text-xs text-muted">{m.notes || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="m-5 flex gap-2 rounded-xl bg-amber-50 p-3 text-xs text-amber-900 ring-1 ring-amber-200 dark:bg-amber-500/10 dark:text-amber-200 dark:ring-amber-500/20">
            <AlertTriangle className="h-4 w-4 flex-none" /> General information. Read the pack leaflet and ask a pharmacist or doctor before using any medicine — especially if pregnant, breastfeeding, treating a child, or taking other medicines.
          </div>
        </Card>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        {c.self_care.length > 0 && <Card><CardHeader icon={CheckCircle2} title="Self-care" /><div className="p-5"><List items={c.self_care} tone="text-emerald-500" /></div></Card>}
        {c.see_doctor.length > 0 && <Card><CardHeader icon={AlertTriangle} title="When to see a doctor" /><div className="p-5"><List items={c.see_doctor} icon={AlertTriangle} tone="text-red-500" /></div></Card>}
        {c.prevention.length > 0 && <Card><CardHeader icon={ShieldCheck} title="Prevention" /><div className="p-5"><List items={c.prevention} /></div></Card>}
      </div>

      <Card className="flex flex-wrap items-center gap-3 p-5">
        <BookOpen className="h-5 w-5 text-accent" /><span className="text-sm font-medium text-ink">Trusted references:</span>
        {c.references.map((r) => <a key={r.label} href={r.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-lg bg-subtle px-3 py-1.5 text-xs font-medium text-ink2 hover:text-accent">{r.label} <ExternalLink className="h-3 w-3" /></a>)}
      </Card>
    </div>
  )
}
