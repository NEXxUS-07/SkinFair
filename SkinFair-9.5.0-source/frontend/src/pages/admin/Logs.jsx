import { useState } from 'react'
import { RefreshCw, ScrollText, Search } from 'lucide-react'
import { Button, Card, CardHeader, EmptyState, ErrorAlert, Segmented, Skeleton } from '../../components/ui'
import useAsync from '../../hooks/useAsync'
import { adminApi } from '../../utils/api'

const TONE = { ERROR: 'text-red-600 dark:text-red-400', CRITICAL: 'text-red-600', WARNING: 'text-amber-600 dark:text-amber-400', INFO: 'text-ink2', DEBUG: 'text-muted' }

export default function Logs() {
  const [level, setLevel] = useState('INFO')
  const [q, setQ] = useState('')
  const [query, setQuery] = useState('')
  const { data, loading, error, reload } = useAsync(() => adminApi.logs({ level, q: query || undefined, limit: 500 }), [level, query])
  return (
    <Card>
      <CardHeader icon={ScrollText} title="Server log" subtitle="The most recent 1,000 lines since the server started"
        action={<div className="flex flex-wrap items-center gap-2">
          <form onSubmit={(e) => { e.preventDefault(); setQuery(q) }} className="relative"><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" /><input className="input w-48 pl-9" placeholder="Filter…" value={q} onChange={(e) => setQ(e.target.value)} /></form>
          <Segmented value={level} onChange={setLevel} options={[['DEBUG', 'All'], ['INFO', 'Info'], ['WARNING', 'Warnings'], ['ERROR', 'Errors']]} />
          <Button size="sm" variant="ghost" onClick={reload} aria-label="Refresh"><RefreshCw className="h-3.5 w-3.5" /></Button></div>} />
      {error && <div className="p-5"><ErrorAlert message={error} onRetry={reload} /></div>}
      {loading ? <div className="p-5"><Skeleton className="h-80" /></div> : !data?.length ? <EmptyState icon={ScrollText} title="Nothing to show" /> : (
        <pre className="max-h-[60vh] overflow-auto p-4 font-mono text-[11.5px] leading-5">
          {data.map((r, i) => <div key={i} className={TONE[r.level]}><span className="text-muted">{r.ts} </span>{r.level.padEnd(7)} <span className="text-muted">{r.logger} [{r.request_id}]</span> {r.message}</div>)}
        </pre>
      )}
    </Card>
  )
}
