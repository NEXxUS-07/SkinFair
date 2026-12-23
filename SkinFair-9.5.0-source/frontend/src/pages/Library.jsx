import { useMemo, useState } from 'react'
import { DiseasePictureSearch } from '../components/DiseaseImages'
import { Link } from 'react-router-dom'
import { BookOpen, Pill, Search, ShieldAlert } from 'lucide-react'
import { Badge, Card, ErrorAlert, PageHeader, Segmented, Skeleton } from '../components/ui'
import useAsync from '../hooks/useAsync'
import { conditionsApi } from '../utils/api'

export const URG = { high: ['red', 'See a doctor promptly'], medium: ['amber', 'Medical review'], low: ['green', 'Routine / self-care'] }

export default function Library() {
  const { data, loading, error, reload } = useAsync(() => conditionsApi.list(), [])
  const [q, setQ] = useState('')
  const [urg, setUrg] = useState('')
  const list = useMemo(() => (data || []).filter((c) => (!urg || c.urgency === urg)
    && `${c.name} ${c.aka.join(' ')} ${c.group} ${c.overview}`.toLowerCase().includes(q.toLowerCase())), [data, q, urg])
  const groups = useMemo(() => [...new Set(list.map((c) => c.group))], [list])

  return (
    <div className="animate-fadein space-y-6">
      <PageHeader eyebrow="Knowledge" title="Condition library" subtitle="31 skin conditions with symptoms, causes, diagnosis, treatment, common medicines (OTC vs prescription), self-care, warning signs and prevention." />
      <DiseasePictureSearch />
      <Card className="flex flex-col gap-3 p-3 md:flex-row md:items-center">
        <div className="relative flex-1"><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search a condition, e.g. eczema, ringworm, mole, acne…" className="input pl-9" /></div>
        <Segmented value={urg} onChange={setUrg} options={[['', 'All'], ['high', 'Urgent'], ['medium', 'Review'], ['low', 'Routine']]} />
      </Card>
      {error && <ErrorAlert message={error} onRetry={reload} />}
      {loading && <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{[...Array(6)].map((_, i) => <Skeleton key={i} className="h-40" />)}</div>}
      {groups.map((g) => (
        <section key={g}>
          <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-muted">{g}</h2>
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {list.filter((c) => c.group === g).map((c) => (
              <Link key={c.slug} to={`/library/${c.slug}`} className="group">
                <Card className="h-full p-5 transition group-hover:-translate-y-0.5 group-hover:shadow-pop">
                  <div className="flex items-start justify-between gap-2">
                    <p className="font-semibold text-ink group-hover:text-accent">{c.name}</p>
                    <Badge tone={URG[c.urgency][0]}>{URG[c.urgency][1]}</Badge>
                  </div>
                  {c.aka.length > 0 && <p className="mt-0.5 text-xs text-muted">Also: {c.aka.slice(0, 3).join(', ')}</p>}
                  <p className="mt-2 line-clamp-3 text-sm text-ink2">{c.overview}</p>
                  <div className="mt-3 flex flex-wrap gap-2 text-[11px] text-muted">
                    {c.n_medications > 0 && <span className="inline-flex items-center gap-1"><Pill className="h-3 w-3" />{c.n_medications} medicines</span>}
                    {c.contagious && <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400"><ShieldAlert className="h-3 w-3" />Contagious</span>}
                  </div>
                </Card>
              </Link>
            ))}
          </div>
        </section>
      ))}
      {data && !list.length && <Card className="p-10 text-center text-sm text-muted"><BookOpen className="mx-auto mb-2 h-6 w-6" />No conditions match “{q}”.</Card>}
    </div>
  )
}
