import { Link } from 'react-router-dom'
import { Box, CreditCard, FlaskConical, Smile, Sparkles, ToggleLeft } from 'lucide-react'
import { Badge, Card, CardHeader, ErrorAlert, Skeleton } from '../../components/ui'
import useAsync from '../../hooks/useAsync'
import api, { money } from '../../utils/api'
import { fmtDate } from '../../utils/classes'
import { roleLabel } from '../../utils/roles'

const ICON = { face_check: Smile, ingredient_check: FlaskConical, scan_3d: Box, payments: CreditCard }
const WHAT = {
  face_check: 'Selfie gives scores for acne, pigmentation, lines, dark circles and redness, with a morning and evening routine.',
  ingredient_check: 'Photo of a cream\'s ingredient list: suits the skin type and condition? Allergens and pregnancy warnings.',
  scan_3d: '3-8 photos around a spot build a 3D height map: height, width, length and volume (with a coin for scale).',
  payments: 'Paid consultations and SkinFair plans through Razorpay or Stripe (or the built-in test mode).',
}
const VERDICT = { avoid: 'red', caution: 'amber', good: 'green', unknown: 'neutral' }
const PAY = { paid: 'green', created: 'amber', failed: 'red', expired: 'neutral', refunded: 'neutral' }

function Stat({ label, value, sub }) {
  return <div className="rounded-2xl bg-subtle p-4"><p className="text-[11px] font-semibold uppercase tracking-wider text-muted">{label}</p><p className="mt-1 text-2xl font-extrabold text-ink">{value}</p>{sub && <p className="text-xs text-muted">{sub}</p>}</div>
}

function Recent({ rows, render, empty }) {
  if (!rows?.length) return <p className="px-5 pb-5 text-sm text-muted">{empty}</p>
  return (
    <ul className="divide-y divide-line">
      {rows.map((r) => (
        <li key={r.id} className="flex items-center gap-3 px-5 py-2.5 text-sm">
          <div className="min-w-0 flex-1"><p className="truncate font-semibold text-ink">{r.user.name}</p><p className="truncate text-xs text-muted">{r.user.email} · {fmtDate(r.created_at)}</p></div>
          {render(r)}
        </li>
      ))}
    </ul>
  )
}

/** 10.0 admin: what the new features are, who may use them, and what people are doing with them. */
export default function NewFeatures() {
  const { data: d, loading, error, reload } = useAsync(() => api.get('/admin/new-features').then((r) => r.data), [])
  if (loading && !d) return <Skeleton className="h-96" />
  if (error) return <ErrorAlert message={error} onRetry={reload} />
  const rev = Object.entries(d.payments.revenue)
  return (
    <div className="space-y-5" data-testid="admin-new-features">
      <Card>
        <CardHeader icon={Sparkles} title="New in SkinFair 10.0" subtitle="What each new feature does and which roles can use it. Admins always have every feature." />
        <div className="grid gap-3 p-5 pt-0 md:grid-cols-2">
          {d.features.map((f) => {
            const Icon = ICON[f.key]
            return (
              <div key={f.key} className="rounded-2xl border border-line p-4">
                <p className="flex items-center gap-2 font-bold text-ink"><Icon className="h-4 w-4 text-accent" /> {f.label}</p>
                <p className="mt-1 text-[13px] text-ink2">{WHAT[f.key]}</p>
                <div className="mt-2 flex flex-wrap gap-1.5">{f.roles.length ? f.roles.map((r) => <Badge key={r} tone="neutral">{roleLabel(r)}</Badge>) : <Badge tone="red">Off for everyone</Badge>}</div>
              </div>
            )
          })}
        </div>
        <div className="flex flex-wrap gap-2 border-t border-line p-4 text-sm">
          <Link to="/admin/features" className="pill-btn !h-9 text-xs"><ToggleLeft className="h-3.5 w-3.5" /> Turn on or off per role</Link>
          <Link to="/plans" className="pill-btn !h-9 text-xs"><CreditCard className="h-3.5 w-3.5" /> Payment settings and plans</Link>
        </div>
      </Card>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Face scans" value={d.face.total} sub={`${d.face.week} this week · average score ${d.face.avg_score}`} />
        <Stat label="Products checked" value={d.products.total} sub={`${d.products.week} this week · ${d.products.avoid} to avoid`} />
        <Stat label="3D scans" value={d.scans.total} sub={`${d.scans.week} this week`} />
        <Stat label="Payments" value={d.payments.paid} sub={`${rev.map(([c, v]) => money(v, c)).join(' + ') || 'no revenue yet'} · ${d.payments.active_plans} active plans`} />
      </div>

      <Card>
        <CardHeader icon={CreditCard} title="Payments" subtitle={!d.payments.enabled ? 'Switched off. Open Payment settings to choose Razorpay or Stripe and add your keys.' : d.payments.test_mode ? 'Test mode: no real money is taken.' : `Live on ${d.payments.gateway === 'stripe' ? 'Stripe' : 'Razorpay'}.`} />
        <Recent rows={d.payments.recent} empty="No payments yet." render={(r) => <>
          <span className="hidden max-w-[200px] truncate text-xs text-muted sm:block">{r.description}</span>
          <span className="font-bold tabular-nums text-ink">{money(r.amount_minor, r.currency)}</span>
          <Badge tone={PAY[r.status] || 'neutral'}>{r.status}</Badge></>} />
      </Card>
      <div className="grid gap-5 lg:grid-cols-3">
        <Card><CardHeader icon={Smile} title="Latest face scans" /><Recent rows={d.face.recent} empty="No face scans yet." render={(r) => <span className="font-bold text-ink">{r.overall}</span>} /></Card>
        <Card><CardHeader icon={FlaskConical} title="Latest product checks" /><Recent rows={d.products.recent} empty="No products checked yet." render={(r) => <><span className="hidden max-w-[110px] truncate text-xs text-muted sm:block">{r.name}</span><Badge tone={VERDICT[r.verdict] || 'neutral'}>{r.verdict}</Badge></>} /></Card>
        <Card><CardHeader icon={Box} title="Latest 3D scans" /><Recent rows={d.scans.recent} empty="No 3D scans yet." render={(r) => <span className="text-xs font-semibold text-ink">{r.height_mm != null ? `${r.height_mm} mm` : r.flat ? 'flat' : 'shape'}</span>} /></Card>
      </div>
    </div>
  )
}
