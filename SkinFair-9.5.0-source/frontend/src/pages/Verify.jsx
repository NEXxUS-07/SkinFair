import { useEffect, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { BadgeCheck, Loader2, ShieldAlert, ShieldCheck } from 'lucide-react'
import AuthShell, { AuthIcon, Field, inputCls, submitCls } from '../components/AuthShell'
import { errorMessage, reviewApi } from '../utils/api'
import { parseTime } from '../utils/clock'

/** Public: check that a printed SkinFair report is genuine and unchanged (no patient details are shown). */
export default function Verify() {
  const { id } = useParams()
  const [sp] = useSearchParams()
  const [code, setCode] = useState(sp.get('c') || '')
  const [res, setRes] = useState(null)
  const [busy, setBusy] = useState(false)
  const check = async (c = code) => {
    if (!id || !c.trim()) return
    setBusy(true)
    try { setRes(await reviewApi.verifyPublic(id, c.trim())) } catch (e) { setRes({ valid: false, error: errorMessage(e) }) } finally { setBusy(false) }
  }
  useEffect(() => { if (sp.get('c')) check(sp.get('c')) }, [id]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <AuthShell>
      <AuthIcon icon={res?.valid === false ? ShieldAlert : res?.valid ? BadgeCheck : ShieldCheck} tone={res?.valid === false ? 'red' : 'brand'} />
      <h2 className="text-[28px] font-extrabold tracking-tight text-ink">Verify a report</h2>
      <p className="mt-1.5 text-sm text-muted">Checks that a SkinFair report is genuine and that its result and doctor review have not changed since it was printed.</p>
      <form className="mt-6 space-y-4" onSubmit={(e) => { e.preventDefault(); check() }}>
        <Field label="Verification code (on the report)" id="code">
          <input id="code" className={`${inputCls} font-mono uppercase tracking-wider`} value={code} onChange={(e) => setCode(e.target.value)} placeholder="XXXX-XXXX-XXXX-XXXX" />
        </Field>
        <button type="submit" disabled={busy || !code.trim()} className={submitCls}>{busy && <Loader2 className="h-4 w-4 animate-spin" />} Check</button>
      </form>
      {res && (res.valid ? (
        <div className="mt-6 rounded-2xl bg-emerald-50 p-4 text-sm text-emerald-900 ring-1 ring-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-100 dark:ring-emerald-500/20">
          <p className="text-base font-extrabold">Genuine report</p>
          <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
            <dt className="opacity-70">AI result</dt><dd className="font-semibold">{res.result} ({Math.round(res.confidence * 100)}%)</dd>
            <dt className="opacity-70">Date</dt><dd>{parseTime(res.created_at).toLocaleString()}</dd>
            <dt className="opacity-70">Doctor review</dt><dd className="capitalize">{res.review_status}{res.reviewer ? ` by ${res.reviewer}` : ''}{res.reviewed_class ? ` (${res.reviewed_class})` : ''}</dd>
          </dl>
        </div>
      ) : (
        <div className="mt-6 rounded-2xl bg-red-50 p-4 text-sm text-red-900 ring-1 ring-red-200 dark:bg-red-500/10 dark:text-red-100 dark:ring-red-500/20">
          <p className="text-base font-extrabold">Not valid</p>
          <p className="mt-1">This code does not match the current report. It may be mistyped, or the report was changed or reviewed again after printing{res.error ? ` (${res.error})` : ''}.</p>
        </div>
      ))}
      <p className="mt-8 text-center text-sm text-muted"><Link to="/login" className="font-semibold text-accent hover:underline">SkinFair sign in</Link></p>
    </AuthShell>
  )
}
