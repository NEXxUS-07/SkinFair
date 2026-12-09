import { useEffect, useState } from 'react'
import { CheckCircle2, Hospital, Loader2, PlugZap, Save, XCircle } from 'lucide-react'
import { Button, Card, CardHeader, ErrorAlert, Skeleton, Switch } from '../../components/ui'
import { useToast } from '../../context/ToastContext'
import api, { errorMessage } from '../../utils/api'

const MODES = [
  ['off', 'Off', 'Results stay in SkinFair (FHIR and HL7 files can still be downloaded from each report).'],
  ['fhir', 'FHIR R4 server', 'Sends a FHIR bundle (Patient, Media, Observation, DiagnosticReport) to a FHIR endpoint over HTTPS.'],
  ['hl7_http', 'HL7 v2 over HTTPS', 'Posts an HL7 v2.5.1 ORU^R01 result message to a web address (interface engines such as Mirth).'],
  ['hl7_mllp', 'HL7 v2 over MLLP (TCP)', 'The classic hospital interface: an HL7 message to a host and port, acknowledged with ACK.'],
]

/** Super admin: connect a hospital record system so results are sent with one click (or after each doctor review). */
export default function HospitalLink() {
  const toast = useToast()
  const [f, setF] = useState(null)
  const [err, setErr] = useState('')
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState('')
  const [test, setTest] = useState(null)
  const load = () => api.get('/admin/hospital-link').then((r) => { setF(r.data); setErr('') }).catch((e) => setErr(errorMessage(e)))
  useEffect(() => { load() }, [])
  if (err) return <ErrorAlert message={err} onRetry={load} />
  if (!f) return <Skeleton className="h-96" />
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === 'number' ? Number(e.target.value) : e.target.value })
  const save = async (extra = {}) => {
    setBusy('save')
    try {
      const { token_set: _t, ...body } = f // eslint-disable-line no-unused-vars
      setF((await api.put('/admin/hospital-link', { ...body, token: token || null, ...extra })).data); setToken('')
      toast.success('Saved')
    } catch (e) { toast.error('Not saved', errorMessage(e)) } finally { setBusy('') }
  }
  const runTest = async () => {
    setBusy('test'); setTest(null)
    try { setTest((await api.post('/admin/hospital-link/test')).data) } catch (e) { setTest({ ok: false, detail: errorMessage(e) }) } finally { setBusy('') }
  }
  return (
    <Card>
      <CardHeader icon={Hospital} title="Hospital link" subtitle="Send results to the hospital record system with one click on each report. Every send is in the audit log." />
      <div className="space-y-5 p-5">
        <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Connection">
          {MODES.map(([v, l, d]) => (
            <button key={v} type="button" role="radio" aria-checked={f.mode === v} onClick={() => setF({ ...f, mode: v })}
              className={`rounded-2xl border p-3 text-left transition ${f.mode === v ? 'border-brand-500 bg-accent-soft ring-1 ring-brand-500' : 'border-line hover:bg-subtle'}`}>
              <span className="block text-sm font-bold text-ink">{l}</span><span className="block text-xs text-muted">{d}</span>
            </button>
          ))}
        </div>
        {(f.mode === 'fhir' || f.mode === 'hl7_http') && (
          <label className="block"><span className="label">{f.mode === 'fhir' ? 'FHIR base address' : 'HL7 web address'}</span>
            <input className="input" placeholder="https://" value={f.url || ''} onChange={set('url')} /></label>
        )}
        {f.mode === 'hl7_mllp' && (
          <div className="grid gap-3 sm:grid-cols-[1fr_140px_auto] sm:items-end">
            <label><span className="label">Host or IP address</span><input className="input" value={f.host || ''} onChange={set('host')} placeholder="his.hospital.local" /></label>
            <label><span className="label">Port</span><input className="input" type="number" min={1} max={65535} value={f.port} onChange={set('port')} /></label>
            <span className="flex h-[46px] items-center gap-2 text-sm font-semibold text-ink2"><Switch checked={!!f.tls} onChange={(v) => setF({ ...f, tls: v })} label="Use TLS" /> TLS</span>
          </div>
        )}
        {f.mode !== 'off' && (
          <>
            {f.mode !== 'hl7_mllp' && (
              <label className="block"><span className="label">Access token (optional)</span>
                <input className="input" type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)}
                  placeholder={f.token_set ? 'Saved (encrypted). Type to replace it.' : 'Bearer token or full Authorization value'} /></label>
            )}
            {f.mode !== 'fhir' && (
              <div className="grid gap-3 sm:grid-cols-3">
                <label><span className="label">Sending facility</span><input className="input" maxLength={40} value={f.sending_facility || ''} onChange={set('sending_facility')} /></label>
                <label><span className="label">Receiving application</span><input className="input" maxLength={40} value={f.receiving_app || ''} onChange={set('receiving_app')} /></label>
                <label><span className="label">Receiving facility</span><input className="input" maxLength={40} value={f.receiving_facility || ''} onChange={set('receiving_facility')} /></label>
              </div>
            )}
            <div className="flex items-center justify-between gap-3 rounded-2xl bg-subtle p-3">
              <span className="text-sm"><b className="text-ink">Send automatically after a doctor's review</b><span className="block text-xs text-muted">Confirmed or corrected results go to the hospital system by themselves.</span></span>
              <Switch checked={!!f.auto_on_review} onChange={(v) => setF({ ...f, auto_on_review: v })} label="Send automatically after review" />
            </div>
          </>
        )}
        {test && <p className={`flex items-center gap-2 text-sm font-semibold ${test.ok ? 'text-emerald-700 dark:text-emerald-300' : 'text-red-600'}`}>{test.ok ? <CheckCircle2 className="h-4 w-4" /> : <XCircle className="h-4 w-4" />}{test.detail}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          {f.token_set && <Button variant="ghost" onClick={() => save({ token: '-' })}>Remove token</Button>}
          <Button variant="secondary" onClick={runTest} disabled={!!busy || f.mode === 'off'}>{busy === 'test' ? <Loader2 className="h-4 w-4 animate-spin" /> : <PlugZap className="h-4 w-4" />} Test connection</Button>
          <Button onClick={() => save()} disabled={!!busy}>{busy === 'save' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save</Button>
        </div>
        <p className="text-xs text-muted">The test checks the connection without sending patient data. Save first, then test.</p>
      </div>
    </Card>
  )
}
