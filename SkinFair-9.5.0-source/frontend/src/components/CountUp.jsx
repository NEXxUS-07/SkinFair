import { useEffect, useRef, useState } from 'react'

const reduced = () => { try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches } catch { return true } }

/** 9.12: a dashboard number that counts up to its value once (e.g. "85.8%", 1,204, "92.8 %"). Anything that is not a
 *  plain number (text, an element) is shown as it is. */
export default function CountUp({ value, ms = 750 }) {
  const parsed = parse(value)
  const [shown, setShown] = useState(() => (parsed && !reduced() ? format(parsed, 0) : value))
  const done = useRef(false)
  useEffect(() => {
    if (!parsed || reduced()) { setShown(value); return undefined }
    if (done.current) { setShown(value); return undefined }
    let raf, start
    const tick = (t) => {
      start ??= t
      const k = Math.min(1, (t - start) / ms)
      setShown(format(parsed, 1 - (1 - k) ** 3))
      if (k < 1) raf = requestAnimationFrame(tick)
      else { done.current = true; setShown(value) }
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [String(value)])   // eslint-disable-line react-hooks/exhaustive-deps
  return shown
}

export function parse(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? { pre: '', num: v, dec: Number.isInteger(v) ? 0 : 1, post: '', sep: false } : null
  if (typeof v !== 'string') return null
  const m = /^([^\d-]*)(-?[\d,]*\.?\d+)(.*)$/.exec(v)
  if (!m || m[1].length > 3) return null
  const n = m[2].replace(/,/g, '')
  return { pre: m[1], num: Number(n), dec: (n.split('.')[1] || '').length, post: m[3], sep: m[2].includes(',') }
}

export function format(p, k) {
  const x = p.num * k
  const s = p.sep ? x.toLocaleString('en-US', { minimumFractionDigits: p.dec, maximumFractionDigits: p.dec }) : x.toFixed(p.dec)
  return `${p.pre}${s}${p.post}`
}
