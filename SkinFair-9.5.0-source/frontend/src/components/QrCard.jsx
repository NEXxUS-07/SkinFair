import { useEffect, useId, useState } from 'react'
import { Check, Copy } from 'lucide-react'
import { LogoMark } from './Logo'

/** A premium QR code card: rounded dots, rounded corner "eyes", the SkinFair logo in the middle, a gradient frame
 *  and a short caption underneath (the address to type). High error correction keeps it scannable with the logo. */
const EYES = { green: ['#065f46', '#0f172a'], ember: ['#C2410C', '#881337'] }

export function QrCode({ value, size = 220, className = '', tone = 'green' }) {
  const [m, setM] = useState(null)
  const gid = `qr-g${useId().replace(/[^\w-]/g, '')}`
  useEffect(() => {
    let off = false
    if (!value) { setM(null); return undefined }
    import('qrcode').then((Q) => {
      const q = Q.create(value, { errorCorrectionLevel: 'H' })
      if (!off) setM({ n: q.modules.size, get: (r, c) => q.modules.get(r, c) })
    }).catch(() => { if (!off) setM(null) })
    return () => { off = true }
  }, [value])
  if (!m) return <div className={`animate-pulse rounded-2xl bg-subtle ${className}`} style={{ width: size, height: size }} />
  const { n } = m
  const eye = (r, c) => (r < 7 && c < 7) || (r < 7 && c >= n - 7) || (r >= n - 7 && c < 7)
  const hole = Math.ceil(n * 0.24) | 1          // the clear square behind the logo (odd, centred)
  const h0 = (n - hole) / 2
  const inHole = (r, c) => r >= h0 - 0.5 && r < h0 + hole && c >= h0 - 0.5 && c < h0 + hole
  const dots = []
  for (let r = 0; r < n; r += 1) {
    for (let c = 0; c < n; c += 1) {
      if (m.get(r, c) && !eye(r, c) && !inHole(r, c)) dots.push(<rect key={`${r}-${c}`} x={c + 0.04} y={r + 0.04} width={0.92} height={0.92} rx={0.3} />)
    }
  }
  const eyes = [[0, 0], [0, n - 7], [n - 7, 0]].map(([r, c]) => (
    <g key={`e${r}${c}`}>
      <rect x={c + 0.5} y={r + 0.5} width={6} height={6} rx={1.9} fill="none" stroke={`url(#${gid})`} strokeWidth={1} />
      <rect x={c + 2} y={r + 2} width={3} height={3} rx={0.9} fill={`url(#${gid})`} />
    </g>
  ))
  return (
    <div className={`relative ${className}`} style={{ width: size, height: size }}>
      <svg viewBox={`-1 -1 ${n + 2} ${n + 2}`} width={size} height={size} role="img" aria-label="QR code" shapeRendering="geometricPrecision">
        <defs>
          <linearGradient id={gid} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor={(EYES[tone] || EYES.green)[0]} /><stop offset="1" stopColor={(EYES[tone] || EYES.green)[1]} />
          </linearGradient>
        </defs>
        <rect x={-1} y={-1} width={n + 2} height={n + 2} rx={2} fill="#fff" />
        <g fill="#0f172a">{dots}</g>
        {eyes}
      </svg>
      <div className="absolute inset-0 flex items-center justify-center">
        <span className="rounded-[30%] bg-white p-[3px] shadow-[0_4px_14px_-4px_rgba(0,0,0,.35)]">
          <LogoMark className="!h-10 !w-10" />
        </span>
      </div>
    </div>
  )
}

const FRAME = {
  green: 'bg-gradient-to-br from-emerald-400 via-brand-600 to-indigo-900 shadow-[0_24px_50px_-20px_rgba(6,95,70,.55)]',
  ember: 'bg-gradient-to-br from-amber-300 via-[#FF4F1A] to-rose-600 shadow-[0_24px_50px_-18px_rgba(255,79,26,.6)]',
}
const COPY = {
  green: 'bg-gradient-to-r from-brand-600 to-emerald-500',
  ember: 'bg-gradient-to-r from-[#FF4F1A] to-rose-500',
}

export default function QrCard({ value, caption, copyText, title, subtitle, size = 210, children, tone = 'green', top = null, copyLabel = 'Copy address' }) {
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    try { await navigator.clipboard.writeText(copyText || caption); setCopied(true); setTimeout(() => setCopied(false), 1800) } catch { /* not allowed */ }
  }
  return (
    <div className="flex w-full max-w-[300px] flex-none flex-col items-center" data-testid="qr-card">
      {(title || subtitle) && (
        <div className="mb-3 text-center">
          {title && <p className="text-[15px] font-bold text-ink">{title}</p>}
          {subtitle && <p className="text-xs text-muted">{subtitle}</p>}
        </div>
      )}
      {/* gradient frame (brand green into deep indigo, like a wallet pass) */}
      <div className={`relative rounded-[30px] p-[3px] ${FRAME[tone] || FRAME.green} ${top ? 'mt-9' : ''}`}>
        {top && <div className="absolute left-1/2 top-0 -translate-x-1/2 -translate-y-1/2">{top}</div>}
        <div className={`flex flex-col items-center rounded-[27px] bg-white px-5 pb-4 ${top ? 'pt-12' : 'pt-5'}`}>
          <QrCode value={value} size={size} tone={tone} />
          {caption && <p className="mt-3 max-w-[230px] truncate text-center font-mono text-[13px] font-semibold tracking-[.12em] text-slate-700" title={caption}>{caption}</p>}
        </div>
      </div>
      {(caption || children) && (
        <div className="mt-4 flex w-full flex-col gap-2">
          {caption && (
            <button type="button" onClick={copy} className={`inline-flex h-11 items-center justify-center gap-2 rounded-full ${COPY[tone] || COPY.green} px-5 text-sm font-bold uppercase tracking-wider text-white shadow-button transition active:scale-[.98]`}>
              {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />} {copied ? 'Copied' : copyLabel}
            </button>
          )}
          {children}
        </div>
      )}
    </div>
  )
}
