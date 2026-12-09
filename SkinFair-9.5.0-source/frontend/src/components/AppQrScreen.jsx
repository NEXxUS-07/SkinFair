import { useState } from 'react'
import { ArrowLeft, Download, Globe2, Printer, ScanLine, Share2, Smartphone } from 'lucide-react'
import QrCard from './QrCard'
import { LogoMark } from './Logo'
import { useToast } from '../context/ToastContext'
import { appBase, appLinks, shareApp } from '../utils/shareApp'

const MODES = [
  ['apk', 'Android app', Smartphone, 'Scan to download and install the SkinFair app (APK).'],
  ['web', 'Web app', Globe2, 'Scan to open SkinFair in the browser: iPhone, Android or computer.'],
]

/** "Get SkinFair": a QR code people scan to get the app, as the Android app (APK) or the web app. Copy, share or
 *  open the link; "Printable poster" opens the A4 poster designer. */
export default function AppQrScreen({ onBack, onPoster, clinic }) {
  const toast = useToast()
  const [mode, setMode] = useState(() => { try { return localStorage.getItem('skinfair.qrMode') || 'apk' } catch { return 'apk' } })
  const pick = (m) => { setMode(m); try { localStorage.setItem('skinfair.qrMode', m) } catch { /* ignore */ } }
  const links = appLinks()
  const url = links[mode]
  const short = appBase().replace(/^https?:\/\//, '')
  const [, label, , hint] = MODES.find((m) => m[0] === mode)
  const share = async () => {
    const r = await shareApp(mode)
    if (r === 'copied') toast.success('Link copied', 'Paste it in WhatsApp, SMS or e-mail.')
  }
  return (
    <div className="flex min-h-[100dvh] flex-col bg-[#EDEDED] text-[#111] dark:bg-[#0B0B0C] dark:text-white" data-testid="app-qr-screen" style={{ paddingTop: 'env(safe-area-inset-top)' }}>
      <header className="flex items-center gap-3 px-4 py-4">
        <button type="button" onClick={onBack} aria-label="Back" className="flex h-11 w-11 items-center justify-center rounded-full bg-white shadow-sm dark:bg-white/10"><ArrowLeft className="h-5 w-5" /></button>
        <div className="min-w-0 flex-1">
          <p className="text-[22px] font-extrabold leading-none tracking-tight">Get SkinFair</p>
          <p className="text-[22px] font-extrabold leading-tight tracking-tight text-black/35 dark:text-white/40">scan the code</p>
        </div>
        <button type="button" onClick={share} aria-label="Share the app" className="flex h-11 w-11 items-center justify-center rounded-full bg-white shadow-sm dark:bg-white/10"><Share2 className="h-5 w-5" /></button>
      </header>

      <div className="mx-auto w-full max-w-md flex-1 px-4 pb-8">
        {/* APK / Web pill toggle */}
        <div role="tablist" aria-label="What the QR code opens" className="grid grid-cols-2 gap-1 rounded-full bg-black p-1 shadow-lg">
          {MODES.map(([k, l, Icon]) => (
            <button key={k} type="button" role="tab" aria-selected={mode === k} onClick={() => pick(k)} data-testid={`qr-mode-${k}`}
              className={`inline-flex h-11 items-center justify-center gap-2 rounded-full text-sm font-bold transition ${mode === k ? 'bg-[#FF4F1A] text-white shadow' : 'text-white/60'}`}>
              <Icon className="h-4 w-4" /> {l}
            </button>
          ))}
        </div>

        <div className="mt-6 flex justify-center">
          <QrCard value={url} caption={short} copyText={url} tone="ember" size={220} copyLabel="Copy link"
            title={clinic || 'SkinFair'} subtitle={hint}
            top={<span className="flex h-[72px] w-[72px] items-center justify-center rounded-full bg-white p-1.5 shadow-[0_10px_30px_-10px_rgba(255,79,26,.7)] ring-4 ring-[#FF4F1A]/25"><LogoMark className="!h-14 !w-14" /></span>}>
            <a href={mode === 'apk' ? links.apkFile : links.webApp} target="_blank" rel="noreferrer" download={mode === 'apk' ? 'SkinFair-AI.apk' : undefined}
              className="inline-flex h-11 items-center justify-center gap-2 rounded-full bg-black text-sm font-bold text-white dark:bg-white dark:text-black">
              {mode === 'apk' ? <Download className="h-4 w-4" /> : <Globe2 className="h-4 w-4" />} {mode === 'apk' ? 'Download the APK' : 'Open the web app'}
            </a>
          </QrCard>
        </div>

        <div className="mt-6 rounded-[26px] bg-white p-4 shadow-sm dark:bg-white/5">
          <div className="flex items-center gap-3">
            <span className="flex h-11 w-11 flex-none items-center justify-center rounded-full bg-[#FF4F1A]/10 text-[#FF4F1A]"><ScanLine className="h-5 w-5" /></span>
            <div className="min-w-0">
              <p className="text-sm font-bold">Scan with the phone camera</p>
              <p className="text-xs text-black/50 dark:text-white/50">{label}: {mode === 'apk' ? 'Android asks once to allow installing from the browser.' : 'Works on any phone; add it to the home screen.'}</p>
            </div>
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <button type="button" onClick={share} className="inline-flex h-11 items-center justify-center gap-2 rounded-full bg-[#EDEDED] text-sm font-bold dark:bg-white/10"><Share2 className="h-4 w-4" /> Share link</button>
            {onPoster && <button type="button" onClick={onPoster} data-testid="open-poster" className="inline-flex h-11 items-center justify-center gap-2 rounded-full bg-[#EDEDED] text-sm font-bold dark:bg-white/10"><Printer className="h-4 w-4" /> Printable poster</button>}
          </div>
        </div>
      </div>
    </div>
  )
}
