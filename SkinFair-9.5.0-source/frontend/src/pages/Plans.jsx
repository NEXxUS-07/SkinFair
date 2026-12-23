import { useEffect, useState } from 'react'
import RazorpayGuide from '../components/RazorpayGuide'
import { useNavigate, useParams } from 'react-router-dom'
import { BadgeCheck, CheckCircle2, CreditCard, Crown, ExternalLink, Loader2, Lock, Receipt, RefreshCw, ShieldCheck, XCircle } from 'lucide-react'
import { Badge, Button, Card, EmptyState, PageHeader, Segmented, Toggle } from '../components/ui'
import { useAuth } from '../context/AuthContext'
import { useToast } from '../context/ToastContext'
import useAsync from '../hooks/useAsync'
import { errorMessage, money, payApi } from '../utils/api'
import { fmtDate } from '../utils/classes'
import { feel } from '../utils/feel'

/** Start a payment: the gateway's own page opens (browser); a test payment opens the in-app test page. */
export async function startPayment(nav, purpose, ref) {
  const o = await payApi.order(purpose, ref)
  try { sessionStorage.setItem('sf_pay_last', o.id) } catch { /* private mode */ }
  if (o.checkout_url?.startsWith('/')) nav(o.checkout_url)
  else { window.open(o.checkout_url, '_blank', 'noopener'); nav(`/payments/return/${o.id}`) }
  return o
}

/** 10.0 plans and payments. */
export default function Plans() {
  const nav = useNavigate()
  const toast = useToast()
  const { user } = useAuth()
  const cfg = useAsync(() => payApi.config(), [])
  const mine = useAsync(() => payApi.mine(), [])
  const [busy, setBusy] = useState('')
  const c = cfg.data
  const buy = async (key) => {
    setBusy(key)
    try { await startPayment(nav, 'plan', key) } catch (e) { toast.error('Payment could not start', errorMessage(e)) } finally { setBusy('') }
  }
  const orders = Array.isArray(mine.data) ? mine.data : []
  return (
    <div className="animate-fadein space-y-5" data-testid="plans-page">
      <PageHeader title="Plans & payments" subtitle="Paid consultations and SkinFair plans" />
      {c?.active_plan && (
        <div className="animate-pop rounded-[28px] bg-gradient-to-br from-[#1B2846] to-[#070B16] p-5 text-white shadow-pop">
          <p className="flex items-center gap-2 text-[12px] font-bold uppercase tracking-[.16em] text-white/70"><Crown className="h-4 w-4 text-amber-300" /> Your plan</p>
          <p className="mt-1 text-[22px] font-extrabold">{c.active_plan.name}</p>
          <p className="text-[13px] text-white/70">Active until {fmtDate(c.active_plan.ends_at)}</p>
        </div>
      )}
      {c && !c.enabled && <Card className="p-5"><EmptyState icon={Lock} title="Payments are not switched on" text={user?.role === 'super_admin' ? 'Turn them on below: choose Razorpay or Stripe and add your keys, or try the test mode.' : 'Your clinic has not switched on payments yet.'} /></Card>}
      {c?.enabled && (
        <>
          {c.test_mode && <p className="rounded-2xl bg-amber-500/12 px-4 py-2.5 text-[13px] font-semibold text-amber-800 dark:text-amber-300">Test mode: no real money is taken.</p>}
          <div className="grid gap-4 md:grid-cols-3">
            {c.plans.map((p, i) => (
              <Card key={p.key} className="pl-card flex flex-col p-5" style={{ '--i': i }}>
                <p className="text-[15px] font-bold text-ink">{p.name}</p>
                <p className="mt-2 text-[30px] font-extrabold leading-none text-ink">{money(p.price_minor, c.currency)}</p>
                <p className="text-[12px] text-muted">{p.days >= 360 ? 'per year' : p.days >= 28 ? 'per month' : `for ${p.days} days`}</p>
                <ul className="mt-4 flex-1 space-y-2">{(p.features || []).map((f) => <li key={f} className="flex gap-2 text-[14px] text-ink2"><CheckCircle2 className="mt-0.5 h-4 w-4 flex-none text-accent" />{f}</li>)}</ul>
                <Button className="mt-5 w-full" onClick={() => buy(p.key)} disabled={!!busy} data-testid={`buy-${p.key}`}>{busy === p.key ? <Loader2 className="h-4 w-4 animate-spin" /> : <CreditCard className="h-4 w-4" />} Choose</Button>
              </Card>
            ))}
          </div>
          <p className="flex items-center gap-2 px-1 text-[12px] text-muted"><ShieldCheck className="h-4 w-4" /> You pay on {c.gateway === 'stripe' ? 'Stripe' : c.gateway === 'razorpay' ? 'Razorpay' : 'the test page'}: SkinFair never sees your card or UPI details. Consultation fee: {money(c.consult_fee_minor, c.currency)} (pay from Appointments).</p>
        </>
      )}
      <Card className="p-5">
        <p className="flex items-center gap-2 text-sm font-bold text-ink"><Receipt className="h-4 w-4 text-accent" /> Your payments</p>
        {!orders.length ? <p className="mt-2 text-sm text-muted">No payments yet.</p> : (
          <ul className="mt-3 divide-y divide-line">
            {orders.map((o) => (
              <li key={o.id} className="flex items-center gap-3 py-2.5">
                <div className="min-w-0 flex-1"><p className="truncate text-sm font-semibold text-ink">{o.description}</p><p className="text-xs text-muted">{fmtDate(o.created_at)} · {o.gateway}</p></div>
                <span className="text-sm font-bold tabular-nums text-ink">{money(o.amount_minor, o.currency)}</span>
                <StatusBadge s={o.status} />
                {o.status === 'created' && <button type="button" className="icon-btn h-9 w-9" aria-label="Check payment" onClick={() => nav(`/payments/return/${o.id}`)}><RefreshCw className="h-4 w-4" /></button>}
              </li>
            ))}
          </ul>
        )}
      </Card>
      {user?.role === 'super_admin' && <PaymentAdmin onSaved={() => cfg.reload()} />}
    </div>
  )
}

function StatusBadge({ s }) {
  const m = { paid: ['green', 'Paid'], created: ['amber', 'Waiting'], failed: ['red', 'Failed'], expired: ['neutral', 'Expired'], refunded: ['neutral', 'Refunded'] }[s] || ['neutral', s]
  return <Badge tone={m[0]}>{m[1]}</Badge>
}

/** After the gateway page: the server asks the gateway (never trusts the redirect). */
export function PaymentReturn() {
  const { id } = useParams()
  const nav = useNavigate()
  const [o, setO] = useState(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    let stop = false, n = 0
    const tick = async () => {
      try {
        const r = await payApi.status(id)
        if (stop) return
        setO(r)
        if (r.status === 'paid') { feel.success(); return }
        if (r.status !== 'created') return
      } catch (e) { if (!stop) setErr(errorMessage(e)) }
      if (++n < 60 && !stop) setTimeout(tick, n < 10 ? 2500 : 6000)
    }
    tick()
    return () => { stop = true }
  }, [id])
  const paid = o?.status === 'paid'
  return (
    <div className="mx-auto max-w-md animate-fadein py-6" data-testid="pay-return">
      <Card className="p-6 text-center">
        {paid ? <CheckCircle2 className="pr-pop mx-auto h-16 w-16 text-emerald-500" /> : o && o.status !== 'created' ? <XCircle className="mx-auto h-16 w-16 text-red-500" /> : <Loader2 className="mx-auto h-14 w-14 animate-spin text-accent" />}
        <h2 className="mt-3 text-xl font-extrabold text-ink" data-testid="pay-status">{paid ? 'Payment received' : o && o.status !== 'created' ? `Payment ${o.status}` : 'Waiting for the payment…'}</h2>
        {o && <p className="mt-1 text-sm text-muted">{o.description} · {money(o.amount_minor, o.currency)}</p>}
        {!paid && o?.status === 'created' && o.checkout_url && !o.checkout_url.startsWith('/') && <Button variant="secondary" className="mt-4" onClick={() => window.open(o.checkout_url, '_blank', 'noopener')}><ExternalLink className="h-4 w-4" /> Open the payment page again</Button>}
        {err && <p className="mt-3 text-sm text-red-600">{err}</p>}
        <Button className="mt-5 w-full" onClick={() => nav(o?.purpose === 'consult' ? '/appointments' : '/plans')}>{paid ? 'Done' : 'Back'}</Button>
      </Card>
    </div>
  )
}

/** Built-in test gateway page (test mode only): simulates paying, no money moves. */
export function TestPay() {
  const { id } = useParams()
  const nav = useNavigate()
  const toast = useToast()
  const [o, setO] = useState(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { payApi.status(id).then(setO).catch(() => {}) }, [id])
  const pay = async () => {
    setBusy(true)
    try { await payApi.testPay(id); nav(`/payments/return/${id}`, { replace: true }) } catch (e) { toast.error('Test payment failed', errorMessage(e)) } finally { setBusy(false) }
  }
  return (
    <div className="mx-auto max-w-md animate-fadein py-6" data-testid="test-pay">
      <Card className="overflow-hidden">
        <div className="bg-gradient-to-br from-amber-400 to-orange-500 p-5 text-white"><p className="text-[11px] font-bold uppercase tracking-[.16em]">Test payment page</p><p className="mt-1 text-2xl font-extrabold">{o ? money(o.amount_minor, o.currency) : '…'}</p><p className="text-sm text-white/90">{o?.description}</p></div>
        <div className="space-y-3 p-5">
          <p className="text-sm text-ink2">This is the built-in test gateway. No card is needed and no money is taken. Real payments go through Razorpay or Stripe once an administrator adds the keys.</p>
          <Button className="w-full" size="lg" onClick={pay} disabled={busy || o?.status !== 'created'} data-testid="test-pay-btn">{busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <BadgeCheck className="h-5 w-5" />} Pay (test)</Button>
          <Button variant="secondary" className="w-full" onClick={() => nav(-1)}>Cancel</Button>
        </div>
      </Card>
    </div>
  )
}

export function PaymentAdmin({ onSaved }) {
  const toast = useToast()
  const a = useAsync(() => payApi.admin(), [])
  const [f, setF] = useState(null)
  useEffect(() => { if (a.data && !f) setF({ ...a.data, enabled: a.data.enabled_setting, plansText: JSON.stringify(a.data.plans, null, 1), consult: a.data.consult_fee_minor / 100 }) }, [a.data]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!f) return null
  const field = 'w-full rounded-2xl border border-line bg-surface px-3.5 py-2.5 text-[14px] text-ink outline-none focus:border-accent'
  const save = async () => {
    let plans
    try { plans = JSON.parse(f.plansText) } catch { toast.error('Plans are not valid', 'Check the list of plans (JSON).'); return }
    try {
      const out = await payApi.saveAdmin({ enabled: f.enabled, gateway: f.gateway, currency: f.currency, consult_fee_minor: Math.round(Number(f.consult) * 100), plans,
        razorpay_key_id: f.razorpay_key_id || undefined, razorpay_key_secret: f.rzs || undefined, stripe_secret_key: f.sts || undefined })
      setF({ ...f, ...out, rzs: '', sts: '' }); toast.success('Payment settings saved'); onSaved?.()
    } catch (e) { toast.error('Not saved', errorMessage(e)) }
  }
  return (
    <Card className="space-y-4 p-5" data-testid="pay-admin">
      <p className="text-sm font-bold text-ink">Payment settings (super admin)</p>
      <Toggle checked={!!f.enabled} onChange={(v) => setF({ ...f, enabled: v })} label="Payments switched on" />
      <Segmented options={[['test', 'Test mode'], ['razorpay', 'Razorpay (India)'], ['stripe', 'Stripe']]} value={f.gateway} onChange={(v) => setF({ ...f, gateway: v })} />
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block"><span className="text-xs font-semibold text-muted">Currency</span><input className={`${field} mt-1`} value={f.currency} maxLength={3} onChange={(e) => setF({ ...f, currency: e.target.value.toUpperCase() })} /></label>
        <label className="block"><span className="text-xs font-semibold text-muted">Consultation fee</span><input className={`${field} mt-1`} inputMode="decimal" value={f.consult} onChange={(e) => setF({ ...f, consult: e.target.value.replace(/[^0-9.]/g, '') })} /></label>
      </div>
      {f.gateway === 'razorpay' && <RazorpayGuide f={f} />}
      {f.gateway === 'razorpay' && <div className="grid gap-3 sm:grid-cols-2">
        <label className="block"><span className="text-xs font-semibold text-muted">Key id (rzp_live_… or rzp_test_…)</span><input className={`${field} mt-1`} value={f.razorpay_key_id || ''} onChange={(e) => setF({ ...f, razorpay_key_id: e.target.value.trim() })} /></label>
        <label className="block"><span className="text-xs font-semibold text-muted">Key secret {f.razorpay_secret_set ? '(saved, enter to replace)' : ''}</span><input type="password" autoComplete="off" className={`${field} mt-1`} value={f.rzs || ''} onChange={(e) => setF({ ...f, rzs: e.target.value })} /></label>
      </div>}
      {f.gateway === 'stripe' && <label className="block"><span className="text-xs font-semibold text-muted">Secret key (sk_live_… or sk_test_…) {f.stripe_secret_set ? '(saved, enter to replace)' : ''}</span><input type="password" autoComplete="off" className={`${field} mt-1`} value={f.sts || ''} onChange={(e) => setF({ ...f, sts: e.target.value })} /></label>}
      <label className="block"><span className="text-xs font-semibold text-muted">Plans (key, name, price_minor in paise/cents, days, features)</span><textarea className={`${field} mt-1 min-h-[140px] font-mono text-[12px]`} value={f.plansText} onChange={(e) => setF({ ...f, plansText: e.target.value })} /></label>
      {f.panderm_off && <p className="rounded-2xl bg-subtle p-3 text-[12.5px] text-ink2">Real payments are on, so the PanDerm model (licensed for non-commercial use only) is left out of the analysis automatically.</p>}
      {!f.ready && f.gateway !== 'test' && <p className="text-[12.5px] text-amber-700 dark:text-amber-300">Add the keys to use this gateway.</p>}
      <div className="flex flex-wrap gap-2">
        <Button onClick={save} data-testid="pay-admin-save">Save payment settings</Button>
        {f.gateway !== 'test' && <Button variant="secondary" data-testid="pay-admin-check" onClick={async () => {
          try { const r = await payApi.check(); setF((x) => ({ ...x, checked: r.ok })); (r.ok ? toast.success : toast.error)(r.ok ? 'Keys work' : 'Keys did not work', r.message) }
          catch (e) { toast.error('Could not check', errorMessage(e)) }
        }}>Test the keys</Button>}
      </div>
    </Card>
  )
}
