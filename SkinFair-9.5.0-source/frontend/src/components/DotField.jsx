import { useEffect, useRef } from 'react'

/** The new look's background: a fine dot grid. With a mouse the dots near the pointer lean toward it and glow orange;
 *  on touch screens (the phone app) a slow orange shimmer sweeps across the dots like a reflection, and the finger
 *  pulls them too. Fast: the plain grid is drawn once into a cached layer, each frame only redraws the dots that move.
 *  Pauses when the app is hidden; off with "reduce motion". */
/** the app's accent colour (--ember) as "r,g,b" for the canvas */
const emberRgb = () => { try { return (getComputedStyle(document.documentElement).getPropertyValue('--ember').trim() || '255 79 26').split(/\s+/).join(',') } catch { return '255,79,26' } }

export default function DotField({ gap = 26, radius = 140, tint }) {
  const ref = useRef(null)
  useEffect(() => {
    const cv = ref.current
    if (!cv) return undefined
    const ctx = cv.getContext('2d')
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    const touch = window.matchMedia?.('(pointer: coarse)').matches
    const base = document.createElement('canvas')
    const bctx = base.getContext('2d')
    let w = 0, h = 0, dpr = 1, raf = 0, last = 0, t0 = performance.now()
    const ptr = { x: -9999, y: -9999, tx: -9999, ty: -9999, on: 0, ton: 0 }
    const dark = () => document.documentElement.classList.contains('dark')
    const DOT = 1.2

    const paintBase = () => {
      base.width = cv.width; base.height = cv.height
      bctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      bctx.fillStyle = dark() ? 'rgba(255,255,255,0.10)' : 'rgba(0,0,0,0.12)'
      bctx.beginPath()
      for (let y = gap / 2; y < h; y += gap) for (let x = gap / 2; x < w; x += gap) { bctx.moveTo(x + DOT, y); bctx.arc(x, y, DOT, 0, 6.2832) }
      bctx.fill()
    }
    const size = () => {
      dpr = Math.min(1.5, window.devicePixelRatio || 1)
      w = cv.clientWidth; h = cv.clientHeight
      cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      paintBase(); frame(performance.now())
    }
    // one dot drawn over the cached grid: cover the grey dot, then the orange one at its new place
    const lit = (x, y, k, px, py) => {
      ctx.fillStyle = `rgba(${tint || emberRgb()},${(0.2 + k * 0.8).toFixed(3)})`
      ctx.beginPath(); ctx.arc(px, py, DOT + k * 2, 0, 6.2832); ctx.fill()
    }
    const frame = (now) => {
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.clearRect(0, 0, cv.width, cv.height)
      ctx.drawImage(base, 0, 0)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      // shimmer (touch screens): a soft diagonal band of orange that travels across the screen every ~7 s
      if (touch && !still) {
        const t = ((now - t0) / 7000) % 1
        const span = w + h, band = 120
        const c = -band + t * (span + band * 2)
        for (let y = gap / 2; y < h; y += gap) {
          const x0 = Math.max(gap / 2, Math.floor((c - band - y) / gap) * gap + gap / 2)
          for (let x = x0; x < w && x + y < c + band; x += gap) {
            const d = Math.abs(x + y - c) / band
            if (d >= 1) continue
            const k = (1 - d) ** 2 * 0.55
            const s = Math.sin((x * 0.05) + now / 900) * 2 * k
            lit(x, y, k, x + s, y - s)
          }
        }
      }
      if (ptr.on > 0.01) {
        const x1 = Math.max(gap / 2, Math.floor((ptr.x - radius) / gap) * gap + gap / 2), x2 = ptr.x + radius
        const y1 = Math.max(gap / 2, Math.floor((ptr.y - radius) / gap) * gap + gap / 2), y2 = ptr.y + radius
        for (let y = y1; y < y2 && y < h; y += gap) {
          for (let x = x1; x < x2 && x < w; x += gap) {
            const dx = ptr.x - x, dy = ptr.y - y, d = Math.sqrt(dx * dx + dy * dy)
            if (d >= radius) continue
            const k = (1 - d / radius) ** 2 * ptr.on, m = (d || 1)
            lit(x, y, k, x + (dx / m) * k * gap * 0.7, y + (dy / m) * k * gap * 0.7)
          }
        }
      }
    }
    const tick = (now) => {
      raf = 0
      if (document.hidden) return
      // time-based easing (10.0): the same feel on 60, 90 and 120 Hz screens
      const dt = Math.min(0.1, (now - (ptr.at || now - 16.7)) / 1000); ptr.at = now
      const k1 = 1 - Math.pow(0.75, dt * 60), k2 = 1 - Math.pow(0.86, dt * 60)
      ptr.x += (ptr.tx - ptr.x) * k1; ptr.y += (ptr.ty - ptr.y) * k1; ptr.on += (ptr.ton - ptr.on) * k2
      const moving = Math.abs(ptr.tx - ptr.x) > 0.3 || Math.abs(ptr.ty - ptr.y) > 0.3 || Math.abs(ptr.ton - ptr.on) > 0.01
      // the shimmer runs at ~30 frames a second to keep the phone cool; the pointer at full speed
      if (moving || now - last > 33) { frame(now); last = now }
      if (moving || (touch && !still)) raf = requestAnimationFrame(tick)
    }
    const kick = () => { if (!raf && !still) raf = requestAnimationFrame(tick) }
    const move = (e) => {
      const r = cv.getBoundingClientRect()
      ptr.tx = e.clientX - r.left; ptr.ty = e.clientY - r.top
      if (ptr.on < 0.02) { ptr.x = ptr.tx; ptr.y = ptr.ty }
      ptr.ton = 1; kick()
    }
    const leave = () => { ptr.ton = 0; kick() }
    const up = (e) => { if (e.pointerType !== 'mouse') leave() }
    const vis = () => { if (!document.hidden) kick() }
    const theme = () => { paintBase(); frame(performance.now()) }
    size()
    const ro = new ResizeObserver(size); ro.observe(cv)
    const mo = new MutationObserver(theme); mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
    window.addEventListener('pointermove', move, { passive: true })
    window.addEventListener('pointerdown', move, { passive: true })
    window.addEventListener('pointerup', up, { passive: true })
    document.addEventListener('pointerleave', leave)
    document.addEventListener('visibilitychange', vis)
    window.addEventListener('blur', leave)
    if (touch) kick()
    return () => {
      cancelAnimationFrame(raf); ro.disconnect(); mo.disconnect()
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerdown', move); window.removeEventListener('pointerup', up)
      document.removeEventListener('pointerleave', leave); document.removeEventListener('visibilitychange', vis); window.removeEventListener('blur', leave)
    }
  }, [gap, radius])
  return <canvas ref={ref} aria-hidden="true" data-testid="dot-field" className="pointer-events-none fixed inset-0 z-0 h-full w-full" />
}
