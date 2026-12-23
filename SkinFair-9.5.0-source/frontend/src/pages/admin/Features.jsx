import { useEffect, useState } from 'react'
import { Loader2, Save, ToggleLeft } from 'lucide-react'
import { Button, Card, CardHeader, ErrorAlert, Skeleton } from '../../components/ui'
import { useToast } from '../../context/ToastContext'
import useAsync from '../../hooks/useAsync'
import { adminApi, errorMessage } from '../../utils/api'
import { roleLabel } from '../../utils/roles'

const NEW10 = ['face_check', 'ingredient_check', 'scan_3d', 'payments']

export default function Features() {
  const toast = useToast()
  const { data, loading, error, reload } = useAsync(() => adminApi.features(), [])
  const [allowed, setAllowed] = useState(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (data) setAllowed(data.allowed) }, [data])
  if (loading || (!allowed && !error)) return <Skeleton className="h-72" />
  if (error) return <ErrorAlert message={error} onRetry={reload} />
  const roles = data.roles.filter((r) => r !== 'super_admin' && r !== 'admin')
  const toggle = (f, r) => setAllowed((a) => ({ ...a, [f]: a[f]?.includes(r) ? a[f].filter((x) => x !== r) : [...(a[f] || []), r] }))
  const save = async () => {
    setBusy(true)
    try { setAllowed(await adminApi.saveFeatures(allowed)); toast.success('Feature switches saved', 'Changes apply when people next load the app.') } catch (e) { toast.error('Could not save', errorMessage(e)) } finally { setBusy(false) }
  }
  return (
    <Card>
      <CardHeader icon={ToggleLeft} title="Features per role" subtitle="Turned-off features are hidden from the menu and refused by the server. Admins and super admins always have every feature, the newest included." />
      <div className="overflow-x-auto">
        <table className="w-full min-w-[560px] text-sm">
          <thead className="bg-subtle/60 text-left text-[11px] uppercase tracking-wide text-muted"><tr><th className="px-5 py-2.5">Feature</th>{roles.map((r) => <th key={r} className="px-5 py-2.5 text-center">{roleLabel(r)}</th>)}</tr></thead>
          <tbody className="divide-y divide-line">
            {Object.entries(data.features).map(([f, label]) => (
              <tr key={f}><td className="px-5 py-3 font-medium text-ink">{label}{NEW10.includes(f) && <span className="ml-2 rounded-full bg-accent/12 px-2 py-0.5 text-[10px] font-bold uppercase text-accent">New in 10.0</span>}</td>
                {roles.map((r) => <td key={r} className="px-5 py-3 text-center"><input type="checkbox" aria-label={`${label} for ${roleLabel(r)}`} className="h-4 w-4 accent-brand-600" checked={!!allowed[f]?.includes(r)} onChange={() => toggle(f, r)} /></td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex justify-end border-t border-line p-4"><Button onClick={save} disabled={busy}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save</Button></div>
    </Card>
  )
}
