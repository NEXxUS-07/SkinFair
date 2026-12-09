import { ONLINE_SERVER } from '../utils/native'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { AlertTriangle, ArrowLeft, Check, Download, Globe2, Laptop, Link2, Loader2, Printer, Wifi } from 'lucide-react'
import { LogoMark } from '../components/Logo'
import AppQrScreen from '../components/AppQrScreen'
import { useToast } from '../context/ToastContext'
import api, { errorMessage } from '../utils/api'
import { desktop, isDesktop } from '../utils/desktop'
import { saveFile } from '../utils/download'

const HEADLINES = [
  ['Worried about a mole or a spot on your skin?', 'Check it with your phone in seconds, track how it changes, and book a check-up with our doctors.'],
  ['Check your skin in 30 seconds', 'Take a photo of a mole or a spot, get an explained result and talk to our doctors in the app.'],
  ['Your skin, checked by our clinic', 'Send photos, follow changes over time and get answers from our dermatology team.'],
]
const COLORS = [['green', '#157F46'], ['blue', '#2563EB'], ['violet', '#7C3AED'], ['teal', '#0D9488'], ['rose', '#E11D48'], ['orange', '#EA580C']]
const STEPS = [['Scan the code', 'Download the app (Android) or open it in your browser.'], ['Sign up as a patient', 'Takes a minute. Your photos stay with this clinic.'], ['Photograph the spot', 'Get an explained result, then ask a doctor for a check-up.']]
const TARGETS = [['choose', 'Choice page', 'App or web, people choose', '/get-app'], ['apk', 'Android app (APK)', 'Downloads the app', '/get-app?app=apk'], ['web', 'Web app', 'Opens SkinFair in the browser', '/get-app?app=web']]
const local = (u) => /\/\/(localhost|127\.|0\.0\.0\.0|\[::1\])/.test(u)
const KEY = 'skinfair.poster'

function Section({ n, title, children }) {
  return (
    <section className="border-b border-line/70 px-5 py-4 last:border-0">
      <p className="mb-2.5 flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-muted"><span className="flex h-5 w-5 items-center justify-center rounded-full bg-accent text-[10px] text-white">{n}</span>{title}</p>
      {children}
    </section>
  )
}

/** Clinic poster: all options in one panel on the left, the A4 poster on the right; saved as a PDF or printed. */
export default function Poster() {
  const nav = useNavigate()
  const [view, setView] = useState('qr')     // 'qr': the scan screen (APK or web) · 'poster': the A4 designer
  if (view === 'qr') return <AppQrScreen onBack={() => nav(-1)} onPoster={() => setView('poster')} />
  return <PosterDesigner onBack={() => setView('qr')} />
}

function PosterDesigner({ onBack }) {
  const toast = useToast()
  const saved = useMemo(() => { try { return JSON.parse(localStorage.getItem(KEY) || '{}') } catch { return {} } }, [])
  const [target, setTarget] = useState(saved.target || 'choose')
  const [clinic, setClinic] = useState(saved.clinic || 'Our clinic')
  const [hi, setHi] = useState(saved.hi ?? 0)
  const [custom, setCustom] = useState(saved.custom || '')
  const [color, setColor] = useState(saved.color || 'green')
  // the clinic's fixed internet address comes first: it works for every phone, anywhere
  const [links, setLinks] = useState([['online', 'SkinFair online (fixed address)', ONLINE_SERVER, Globe2], ['here', 'This address', window.location.origin, Laptop]])
  const [pick, setPick] = useState('online')
  const [own, setOwn] = useState(saved.own || '')
  const [qr, setQr] = useState('')
  const [busy, setBusy] = useState(false)
  const box = useRef(null)
  const [scale, setScale] = useState(0.6)

  // the addresses phones can reach: the internet link (remote access) first, then this Wi-Fi
  useEffect(() => {
    if (!isDesktop) return
    desktop.getSettings().then((s) => {
      const out = [['online', 'SkinFair online (fixed address)', ONLINE_SERVER, Globe2]]
      if (s.remote?.state === 'on' && s.remote.url && s.remote.url.replace(/\/+$/, '') !== ONLINE_SERVER) out.push(['internet', 'Internet link (works anywhere)', s.remote.url, Globe2])
      for (const a of s.lan?.addresses || []) out.push([`lan-${a}`, `Wi-Fi in the clinic (${a})`, `http://${a}:${s.lan.port}`, Wifi])
      out.push(['here', 'This computer only', window.location.origin, Laptop])
      setLinks(out)
      setPick(out[0][0])
    }).catch(() => {})
  }, [])
  const url = (pick === 'own' ? own.trim() : links.find((l) => l[0] === pick)?.[2] || window.location.origin).replace(/\/+$/, '')
  const [head, sub] = hi === 'custom' ? [custom || HEADLINES[0][0], HEADLINES[0][1]] : HEADLINES[hi] || HEADLINES[0]
  const accent = COLORS.find((c) => c[0] === color)?.[1] || COLORS[0][1]
  const valid = /^https?:\/\/\S+$/.test(url)

  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify({ clinic, hi, custom, color, own, target })) } catch { /* ignore */ } }, [clinic, hi, custom, color, own, target])
  useEffect(() => {
    if (!valid) { setQr(''); return }
    const path = TARGETS.find((t) => t[0] === target)?.[3] || '/get-app'
    import('qrcode').then((Q) => Q.toDataURL(`${url}${path}`, { width: 520, margin: 1 })).then(setQr).catch(() => setQr(''))
  }, [url, valid, target])
  // the A4 preview always fits the space next to the options
  useEffect(() => {
    const fit = () => {
      const el = box.current
      if (!el) return
      const mmPx = 96 / 25.4
      setScale(Math.min(1, (el.clientWidth - 32) / (210 * mmPx), (el.clientHeight - 32) / (297 * mmPx)))
    }
    fit()
    const ro = new ResizeObserver(fit)
    if (box.current) ro.observe(box.current)
    return () => ro.disconnect()
  }, [])

  const pdf = async () => {
    if (!valid) { toast.error('Check the QR link', 'It must start with http:// or https://'); return }
    setBusy(true)
    try {
      const r = await api.post('/care/poster.pdf', { clinic: clinic.trim() || 'Our clinic', url, headline: head, sub, color, target }, { responseType: 'blob', timeout: 60000 })
      const where = await saveFile(r.data, `SkinFair-poster-${(clinic.trim() || 'clinic').replace(/[^\w-]+/g, '-')}.pdf`)
      toast.success('Poster saved', where)
    } catch (e) { toast.error('Could not make the PDF', errorMessage(e)) } finally { setBusy(false) }
  }

  return (
    <div className="flex h-[100dvh] flex-col bg-canvas text-ink print:block print:h-auto print:bg-white lg:flex-row">
      <style>{'@page{size:A4;margin:0}@media print{.poster-sheet{transform:none!important;margin:0!important}}'}</style>
      {/* ---- options: one panel */}
      <aside className="no-print flex max-h-[55dvh] flex-none flex-col border-b border-line bg-surface lg:max-h-none lg:w-[380px] lg:border-b-0 lg:border-r">
        <div className="flex flex-none items-center gap-3 border-b border-line px-5 py-4">
          <button type="button" onClick={onBack} className="icon-btn !h-10 !w-10" aria-label="Back to the QR code"><ArrowLeft className="h-5 w-5" /></button>
          <div>
            <h1 className="text-lg font-extrabold leading-tight">Clinic poster</h1>
            <p className="text-xs text-muted">Patients scan it to get the app and sign up</p>
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          <Section n="1" title="Clinic name">
            <input value={clinic} onChange={(e) => setClinic(e.target.value)} maxLength={80} className="w-full rounded-2xl border border-line bg-subtle/50 px-3.5 py-2.5 text-sm outline-none focus:border-accent focus:ring-2 focus:ring-accent/20" />
          </Section>
          <Section n="2" title="Headline">
            <div className="space-y-1.5" role="radiogroup" aria-label="Headline">
              {HEADLINES.map(([h], i) => (
                <button key={h} type="button" role="radio" aria-checked={hi === i} onClick={() => setHi(i)}
                  className={`flex w-full items-start gap-2.5 rounded-2xl px-3 py-2.5 text-left text-sm ring-1 transition ${hi === i ? 'bg-accent-soft font-semibold ring-accent' : 'ring-line hover:bg-subtle'}`}>
                  <span className={`mt-0.5 flex h-4 w-4 flex-none items-center justify-center rounded-full ring-2 ${hi === i ? 'bg-accent ring-accent' : 'ring-line'}`}>{hi === i && <Check className="h-3 w-3 text-white" />}</span>{h}
                </button>
              ))}
              <button type="button" role="radio" aria-checked={hi === 'custom'} onClick={() => setHi('custom')}
                className={`flex w-full items-center gap-2.5 rounded-2xl px-3 py-2.5 text-left text-sm ring-1 transition ${hi === 'custom' ? 'bg-accent-soft font-semibold ring-accent' : 'ring-line hover:bg-subtle'}`}>
                <span className={`flex h-4 w-4 flex-none items-center justify-center rounded-full ring-2 ${hi === 'custom' ? 'bg-accent ring-accent' : 'ring-line'}`}>{hi === 'custom' && <Check className="h-3 w-3 text-white" />}</span>My own headline
              </button>
              {hi === 'custom' && <input autoFocus value={custom} onChange={(e) => setCustom(e.target.value)} maxLength={120} placeholder="Write the headline" className="w-full rounded-2xl border border-line bg-subtle/50 px-3.5 py-2.5 text-sm outline-none focus:border-accent" />}
            </div>
          </Section>
          <Section n="3" title="Where the QR code leads">
            <div className="space-y-1.5" role="radiogroup" aria-label="QR link">
              {[...links, ['own', 'Another address', '', Link2]].map(([k, label, u, Icon]) => (
                <button key={k} type="button" role="radio" aria-checked={pick === k} onClick={() => setPick(k)}
                  className={`flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left ring-1 transition ${pick === k ? 'bg-accent-soft ring-accent' : 'ring-line hover:bg-subtle'}`}>
                  <Icon className={`h-4 w-4 flex-none ${pick === k ? 'text-accent' : 'text-muted'}`} />
                  <span className="min-w-0"><span className="block text-sm font-semibold">{label}</span>{u && <span className="block truncate text-[11px] text-muted">{u}</span>}</span>
                </button>
              ))}
              {pick === 'own' && <input autoFocus value={own} onChange={(e) => setOwn(e.target.value)} placeholder="https://skin.myclinic.com" className="w-full rounded-2xl border border-line bg-subtle/50 px-3.5 py-2.5 text-sm outline-none focus:border-accent" />}
              {valid && local(url) && <p className="flex gap-2 rounded-2xl bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-200"><AlertTriangle className="h-4 w-4 flex-none" /> Phones cannot open this address. Turn on “Let phones connect” in Settings, then pick the Wi-Fi or internet link.</p>}
              {!valid && pick === 'own' && own && <p className="text-xs text-red-600">The address must start with http:// or https://</p>}
            </div>
          </Section>
          <Section n="4" title="The QR code opens">
            <div className="grid grid-cols-3 gap-1.5" role="radiogroup" aria-label="The QR code opens">
              {TARGETS.map(([k, l, d]) => (
                <button key={k} type="button" role="radio" aria-checked={target === k} onClick={() => setTarget(k)}
                  className={`rounded-2xl px-2.5 py-2 text-left ring-1 transition ${target === k ? 'bg-accent-soft ring-accent' : 'ring-line hover:bg-subtle'}`}>
                  <span className="block text-xs font-bold">{l}</span><span className="block text-[10px] leading-tight text-muted">{d}</span>
                </button>
              ))}
            </div>
          </Section>
          <Section n="5" title="Colour">
            <div className="flex flex-wrap gap-2.5" role="radiogroup" aria-label="Colour">
              {COLORS.map(([k, hex]) => (
                <button key={k} type="button" role="radio" aria-checked={color === k} aria-label={k} onClick={() => setColor(k)}
                  className={`flex h-9 w-9 items-center justify-center rounded-full ring-offset-2 ring-offset-surface transition ${color === k ? 'ring-2 ring-ink' : ''}`} style={{ background: hex }}>
                  {color === k && <Check className="h-4 w-4 text-white" />}
                </button>
              ))}
            </div>
          </Section>
        </div>
        <div className="grid flex-none grid-cols-2 gap-2 border-t border-line p-4">
          <button type="button" onClick={pdf} disabled={busy || !valid} className="inline-flex h-12 items-center justify-center gap-2 rounded-full bg-accent text-sm font-bold text-white shadow-glow disabled:opacity-50">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />} Save PDF
          </button>
          <button type="button" onClick={() => window.print()} disabled={!valid} className="inline-flex h-12 items-center justify-center gap-2 rounded-full bg-subtle text-sm font-bold ring-1 ring-line disabled:opacity-50"><Printer className="h-4 w-4" /> Print</button>
        </div>
      </aside>

      {/* ---- the A4 poster, scaled to fit */}
      <div ref={box} className="relative min-h-0 flex-1 overflow-hidden bg-subtle/60 print:overflow-visible print:bg-white">
        <div className="absolute left-1/2 top-4 print:static" style={{ transform: `translateX(-50%) scale(${scale})`, transformOrigin: 'top center' }}>
          <article className="poster-sheet flex h-[297mm] w-[210mm] flex-col items-center bg-white px-[18mm] pb-[12mm] pt-0 text-center text-slate-900 shadow-2xl print:shadow-none" style={{ colorScheme: 'light' }}>
            <div className="-mx-[18mm] h-[9mm] w-[210mm] flex-none" style={{ background: accent }} />
            <div className="mt-[10mm] flex items-center gap-3"><LogoMark className="h-14 w-14" /><span className="text-3xl font-extrabold">SkinFair</span></div>
            <p className="mt-3 text-lg font-semibold text-slate-500">{clinic || 'Our clinic'}</p>
            <h2 className="mt-8 text-[44px] font-extrabold leading-tight tracking-tight">{head}</h2>
            <p className="mt-4 max-w-[150mm] text-xl text-slate-600">{sub}</p>
            <div className="mt-9 rounded-3xl bg-slate-100 p-[5mm]">
              {qr ? <img src={qr} alt="QR code to get the SkinFair app" className="h-[78mm] w-[78mm]" /> : <div className="flex h-[78mm] w-[78mm] items-center justify-center text-sm text-slate-400">Enter a valid address</div>}
            </div>
            <p className="mt-4 text-2xl font-extrabold" style={{ color: accent }}>Scan with your phone camera</p>
            <ol className="mt-7 grid w-full grid-cols-3 gap-5 text-left">
              {STEPS.map(([t, d], i) => (
                <li key={t} className="rounded-2xl bg-slate-100 p-5"><span className="flex h-10 w-10 items-center justify-center rounded-full text-lg font-extrabold text-white" style={{ background: accent }}>{i + 1}</span><p className="mt-3 text-lg font-bold">{t}</p><p className="mt-1 text-sm text-slate-600">{d}</p></li>
              ))}
            </ol>
            <p className="mt-auto text-xs text-slate-400">SkinFair is decision support, not a diagnosis. In an emergency call your local emergency number.<br />{url.replace(/^https?:\/\//, '')}</p>
          </article>
        </div>
      </div>
    </div>
  )
}
