import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { CheckCircle2, Link2, Loader2, QrCode, Radar, RefreshCw, ScanLine, Server, WifiOff } from 'lucide-react'
import AuthShell, { Alert, AuthIcon, Field, inputCls, submitCls } from '../components/AuthShell'
import QrScanner from '../components/QrScanner'
import { useT } from '../i18n'
import { discoverClinic, getServer, hasInternet, normalizeServer, PUBLIC_CHANNEL, probeServer, relayFrom, setServer } from '../utils/native'

/** Android app: choose the SkinFair server (scan the QR code shown on the computer, or type an address). */
export default function Connect() {
  const t = useT()
  const nav = useNavigate()
  const [addr, setAddr] = useState(getServer() ? getServer().replace(/^https?:\/\//, '') : '')
  const [scan, setScan] = useState(false)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState(null)
  const [params] = useSearchParams()
  // first start: look for the clinic by itself (no QR code, no address); "Change clinic" opens this page with ?manual=1
  const [finding, setFinding] = useState(() => !getServer() && params.get('manual') !== '1')
  const [step, setStep] = useState('')
  const run = useRef(0)
  const find = useCallback(async () => {
    const me = ++run.current
    setFinding(true); setMsg(null)
    const url = await discoverClinic((x) => { if (run.current === me) setStep(x) })
    if (run.current !== me) return   // the user chose another way meanwhile
    if (url) {
      await setServer(url, url.startsWith('https://') ? PUBLIC_CHANNEL : undefined)
      setStep('Connected')
      setTimeout(() => window.location.assign('/login'), 500)
      return
    }
    setFinding(false)
    setMsg({ ok: false, message: 'Could not find your clinic automatically. Scan the QR code shown on the clinic computer, or type its address.' })
  }, [])
  useEffect(() => { if (finding) find() }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const connect = useCallback(async (value, channel) => {
    const url = normalizeServer(value)
    setBusy(true); setMsg(null)
    let r = await probeServer(url)
    // an internet address that does not answer although this phone is online: the network (often mobile data)
    // blocks these free addresses. Say so, and look for the clinic another way (its Wi-Fi address) by itself.
    if (!r.ok && url.startsWith('https://') && await hasInternet()) {
      r = { ok: false, message: 'Your network blocks this internet address (common on mobile data). Join the clinic\'s Wi-Fi: the app then connects directly. Searching for the clinic now…' }
      setBusy(false); setMsg(r)
      find()
      return
    }
    setBusy(false)
    setMsg(r)
    if (r.ok) {
      await setServer(url, channel)
      setTimeout(() => { window.location.assign('/login') }, 600)
    }
  }, [])
  const onScan = useCallback((text) => {
    setScan(false)
    const url = normalizeServer(text)
    setAddr(url.replace(/^https?:\/\//, ''))
    connect(url, relayFrom(text))
  }, [connect])

  return (
    <AuthShell>
      <AuthIcon icon={Server} />
      <h2 className="text-[28px] font-extrabold tracking-tight text-ink">{t('Connect to SkinFair')}</h2>
      <p className="mt-1.5 text-[15px] text-muted">{t('The app uses the SkinFair on your computer (same Wi-Fi) or a SkinFair server for analysis, history and reports.')}</p>

      {finding ? (
        <div className="mt-10 flex flex-col items-center text-center" role="status">
          <span className="relative flex h-28 w-28 items-center justify-center">
            <span className="absolute inset-0 animate-ping rounded-full bg-accent/20" />
            <span className="absolute inset-3 animate-pulse rounded-full bg-accent/15" />
            <span className="relative flex h-16 w-16 items-center justify-center rounded-full bg-accent text-white shadow-glow"><Radar className="h-8 w-8" /></span>
          </span>
          <p className="mt-6 text-lg font-bold text-ink">{t(step || 'Looking for your clinic…')}</p>
          <p className="mt-1 text-sm text-muted">{t('This takes a few seconds. No QR code needed.')}</p>
          <button type="button" onClick={() => { run.current += 1; setFinding(false) }} className="mt-6 text-sm font-semibold text-accent">{t('Connect another way')}</button>
        </div>
      ) : <>
      <button type="button" onClick={find} className={`${submitCls} mt-8`}><RefreshCw className="h-5 w-5" /> {t('Find my clinic automatically')}</button>
      <button type="button" onClick={() => setScan(true)} className="mt-3 flex h-12 w-full items-center justify-center gap-2 rounded-full bg-surface text-sm font-bold text-ink ring-1 ring-line hover:bg-subtle"><ScanLine className="h-5 w-5" /> {t('Scan the QR code')}</button>
      <ol className="mt-4 list-decimal space-y-1 pl-5 text-sm text-ink2">
        <li>{t('On the clinic computer, SkinFair is open with "Go live for phones" switched on (Admin → Phones & connections).')}</li>
        <li>{t('Join the same Wi-Fi as the computer for the fastest, most reliable connection.')}</li>
        <li>{t('Tap "Find my clinic automatically". After you sign in, the clinic approves your phone once.')}</li>
      </ol>

      <div className="my-6 flex items-center gap-3 text-xs font-semibold uppercase tracking-wider text-muted"><span className="h-px flex-1 bg-line" />{t('or type the address')}<span className="h-px flex-1 bg-line" /></div>
      <form onSubmit={(e) => { e.preventDefault(); if (addr.trim()) connect(addr) }} className="space-y-4">
        <Field label={t('Server address')} id="server">
          <input id="server" className={inputCls} inputMode="url" autoCapitalize="none" autoCorrect="off" placeholder="192.168.1.49:8787"
            value={addr} onChange={(e) => setAddr(e.target.value)} />
        </Field>
        <button type="submit" disabled={busy || !addr.trim()} className={submitCls}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Link2 className="h-4 w-4" />} {t('Connect')}</button>
      </form>
      {msg && (
        <div className="mt-5"><Alert tone={msg.ok ? 'green' : 'red'}>
          <span className="flex items-start gap-2">{msg.ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 flex-none" /> : <WifiOff className="mt-0.5 h-4 w-4 flex-none" />}{t(msg.message)}</span>
        </Alert></div>
      )}
      <button type="button" onClick={() => nav('/quick-check')} className="mt-8 flex w-full items-center justify-center gap-2 rounded-full bg-surface py-3 text-sm font-semibold text-ink ring-1 ring-line hover:bg-subtle">
        <QrCode className="h-4 w-4" /> {t('No connection? Use the offline quick check')}
      </button>
      </>}
      {scan && <QrScanner onResult={onScan} onClose={() => setScan(false)} />}
    </AuthShell>
  )
}
