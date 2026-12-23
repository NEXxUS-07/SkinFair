import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { AlertTriangle, CheckCircle2, Download, Loader2, PackageCheck, RefreshCw, Settings2, ShieldCheck, Sparkles, WifiOff, X } from 'lucide-react'
import { Button, Card, PageHeader } from '../components/ui'
import { checkOffer, updater } from '../utils/appUpdate'
import { isNative, onResume } from '../utils/native'

const mb = (b) => `${(b / 1048576).toFixed(b > 104857600 ? 0 : 1)} MB`

/** 10.2 phone app update page: version, what's new, one in-app download with progress, checks, install. */
export default function AppUpdate() {
  const nav = useNavigate()
  const [offer, setOffer] = useState(null)
  const [stage, setStage] = useState('checking')   // checking | uptodate | ready | downloading | verifying | downloaded | permission | installing | error | web
  const [prog, setProg] = useState({ loaded: 0, total: 0, speed: 0 })
  const [err, setErr] = useState('')
  const [file, setFile] = useState(null)
  const last = useRef({ t: 0, b: 0 })
  const up = updater()

  const load = useCallback(async () => {
    setStage('checking'); setErr('')
    try {
      const o = await checkOffer(); setOffer(o)
      setStage(!isNative ? 'web' : o.newer ? 'ready' : 'uptodate')
    } catch (e) {
      if (!navigator.onLine) { setErr(''); setStage('offline'); return }
      setErr(e.message || 'Could not check for updates'); setStage('error')
    }
  }, [])
  useEffect(() => { const on = () => load(); window.addEventListener('online', on); return () => window.removeEventListener('online', on) }, [load])
  useEffect(() => { load() }, [load])

  useEffect(() => {
    if (!up) return undefined
    let h
    up.addListener('progress', (p) => {
      const now = Date.now(); const dt = (now - last.current.t) / 1000
      const speed = dt > 0.4 ? (p.loaded - last.current.b) / dt : null
      if (speed != null) last.current = { t: now, b: p.loaded }
      setProg((o) => ({ loaded: p.loaded, total: p.total || o.total, speed: speed ?? o.speed }))
      if (p.verifying) setStage('verifying')
    }).then((x) => { h = x })
    return () => h?.remove()
  }, [up])

  const install = useCallback(async (f = file) => {
    if (!f) return
    setStage('installing')
    const r = await up.install({ path: f.path })
    if (r.needsPermission) setStage('permission'); else setTimeout(() => setStage('downloaded'), 2500)
  }, [file, up])

  // came back from Android's "Install unknown apps" screen: carry on
  useEffect(() => {
    let off
    onResume(async () => { if (stage === 'permission' && up && (await up.canInstall()).allowed) install() }).then((f) => { off = f })
    return () => off?.()
  }, [stage, up, install])

  const start = async () => {
    if (!up) { window.open(offer.url, '_blank'); return }      // app older than 10.2: the browser downloads it
    setErr(''); setStage('downloading'); last.current = { t: Date.now(), b: 0 }; setProg({ loaded: 0, total: offer.size || 0, speed: 0 })
    try {
      const f = await up.download({ url: offer.url, sha256: offer.sha256 || '', version: offer.version })
      setFile(f); setStage('downloaded'); install(f)
    } catch (e) {
      if (e?.code === 'CANCELLED' || /Stopped/.test(e?.message)) { setStage('ready'); return }
      setErr(e?.message || 'The download stopped'); setStage('error')
    }
  }
  const pct = prog.total ? Math.min(100, Math.round((prog.loaded / prog.total) * 100)) : 0
  const left = prog.speed > 0 && prog.total ? Math.max(1, Math.round((prog.total - prog.loaded) / prog.speed)) : null
  const R = 54; const C = 2 * Math.PI * R

  return (
    <div className="mx-auto max-w-xl animate-fadein space-y-4" data-testid="app-update-page">
      <PageHeader title="App update" subtitle="Get the newest SkinFair without losing anything" />
      <Card className="relative overflow-hidden p-5 sm:p-6">
        <div className="pointer-events-none absolute -right-16 -top-20 h-56 w-56 rounded-full bg-brand-600/25 blur-3xl" />
        <div className="relative flex flex-col items-center text-center">
          <div className="relative h-[132px] w-[132px]">
            <svg viewBox="0 0 132 132" className="h-full w-full -rotate-90" aria-hidden="true">
              <circle cx="66" cy="66" r={R} fill="none" strokeWidth="10" className="stroke-line" />
              <circle cx="66" cy="66" r={R} fill="none" strokeWidth="10" strokeLinecap="round" className="stroke-brand-600 transition-[stroke-dashoffset] duration-300"
                strokeDasharray={C} strokeDashoffset={stage === 'downloading' ? C * (1 - pct / 100) : ['verifying', 'downloaded', 'installing', 'permission', 'uptodate'].includes(stage) ? 0 : C} />
            </svg>
            <span className="absolute inset-0 flex flex-col items-center justify-center">
              {stage === 'downloading' ? <><b className="text-[30px] font-extrabold leading-none text-ink" data-testid="update-pct">{pct}%</b><span className="mt-1 text-[11px] font-semibold text-muted">{mb(prog.loaded)}</span></>
                : stage === 'checking' || stage === 'verifying' || stage === 'installing' ? <Loader2 className="h-9 w-9 animate-spin text-brand-600" />
                  : stage === 'uptodate' ? <CheckCircle2 className="h-11 w-11 text-emerald-500" />
                    : stage === 'error' ? <AlertTriangle className="h-10 w-10 text-amber-500" />
                      : stage === 'offline' ? <WifiOff className="h-10 w-10 text-muted" />
                      : stage === 'downloaded' || stage === 'permission' ? <PackageCheck className="h-11 w-11 text-brand-600" />
                        : <Download className="h-10 w-10 text-brand-600" />}
            </span>
          </div>
          <p className="mt-3 text-[11px] font-extrabold uppercase tracking-[.16em] text-muted">
            {{ checking: 'Checking…', uptodate: 'Up to date', ready: 'Update available', downloading: 'Downloading', verifying: 'Checking the file', downloaded: 'Ready to install', permission: 'One permission needed', installing: 'Opening the installer', error: 'Something went wrong', offline: 'You are offline', web: 'Phone app' }[stage]}
          </p>
          <h2 className="mt-1 text-[26px] font-extrabold tracking-tight text-ink" data-testid="update-version">
            {stage === 'uptodate' ? `SkinFair ${offer?.mine || ''}` : offer?.version ? `SkinFair ${offer.version}` : 'SkinFair'}
          </h2>
          {offer && <p className="text-[13px] text-muted">{offer.mine ? `You have ${offer.mine}` : ''}{offer.size ? ` · ${mb(offer.size)}` : ''}{stage !== 'uptodate' ? ' · your data stays' : ''}</p>}
          {stage === 'downloading' && <p className="mt-2 text-[12.5px] font-semibold text-muted" data-testid="update-speed">{prog.speed ? `${mb(prog.speed)}/s` : 'Starting…'}{left ? ` · about ${left > 90 ? `${Math.round(left / 60)} min` : `${left} s`} left` : ''}</p>}
          {err && <p className="mt-3 rounded-2xl bg-amber-500/10 px-3 py-2 text-[13px] font-semibold text-amber-700 dark:text-amber-400" data-testid="update-error">{err}</p>}

          <div className="mt-5 grid w-full gap-2">
            {stage === 'ready' && <Button size="lg" className="w-full" onClick={start} data-testid="update-download"><Download className="h-5 w-5" /> Download and install</Button>}
            {stage === 'downloading' && <Button size="lg" variant="secondary" className="w-full" onClick={() => up?.cancel()}><X className="h-5 w-5" /> Stop</Button>}
            {stage === 'downloaded' && <Button size="lg" className="w-full" onClick={() => install()}><PackageCheck className="h-5 w-5" /> Install now</Button>}
            {stage === 'permission' && <>
              <p className="rounded-2xl bg-subtle px-3.5 py-3 text-left text-[13px] leading-snug text-ink">Android asks once: turn on <b>Allow from this source</b> for SkinFair, then come back. The install starts by itself.</p>
              <Button size="lg" className="w-full" onClick={() => up.openInstallSettings()} data-testid="update-permission"><Settings2 className="h-5 w-5" /> Open the setting</Button>
            </>}
            {stage === 'error' && <Button size="lg" className="w-full" onClick={offer?.newer ? start : load}><RefreshCw className="h-5 w-5" /> Try again</Button>}
            {stage === 'offline' && <p className="text-[13px] text-muted" data-testid="update-offline">Connect to the internet or your clinic's Wi-Fi to check for a new version. This page checks again by itself.</p>}
            {stage === 'uptodate' && <Button variant="secondary" className="w-full" onClick={load}><RefreshCw className="h-4 w-4" /> Check again</Button>}
            {stage === 'web' && <a href="/get-app?app=apk" className="press flex h-12 items-center justify-center gap-2 rounded-full bg-brand-600 font-extrabold text-white"><Download className="h-5 w-5" /> Get the Android app</a>}
            {stage !== 'downloading' && stage !== 'installing' && <Button variant="ghost" className="w-full" onClick={() => nav(-1)}>Back</Button>}
          </div>
        </div>
      </Card>

      {offer?.notes?.length > 0 && stage !== 'uptodate' && (
        <Card className="p-5">
          <p className="flex items-center gap-2 text-[15px] font-extrabold text-ink"><Sparkles className="h-4 w-4 text-brand-600" /> What's new</p>
          <ul className="mt-3 space-y-2">{offer.notes.map((n) => <li key={n} className="flex gap-2.5 text-[13.5px] leading-snug text-ink"><span className="mt-1.5 h-1.5 w-1.5 flex-none rounded-full bg-brand-600" />{n}</li>)}</ul>
        </Card>
      )}
      <p className="flex items-start gap-2 px-1 text-[12px] leading-snug text-muted"><ShieldCheck className="mt-0.5 h-4 w-4 flex-none text-emerald-600" />
        The update downloads inside the app as one file, is checked against the server's fingerprint and SkinFair's signature, and is removed after the next update. Android asks you to confirm the install.</p>
    </div>
  )
}
