/** 9.11 live photo helper: light, focus and distance measured on a small copy of each camera frame.
 *  Pure function on RGBA pixels so it can be tested. Distance: share of the centre that is the spot (darker than the
 *  skin around it); about 8-45 % of the centre square is a good close-up. */
export function frameQuality(d, W, H) {
  const g = new Float32Array(W * H)
  let sum = 0
  for (let i = 0; i < W * H; i++) { const v = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2]; g[i] = v; sum += v }
  const mean = sum / g.length
  let ls = 0, lq = 0, n = 0
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
    const i = y * W + x
    const l = g[i - 1] + g[i + 1] + g[i - W] + g[i + W] - 4 * g[i]
    ls += l; lq += l * l; n++
  }
  const sharp = lq / n - (ls / n) ** 2
  // centre square vs. border ring: the spot is the part of the centre clearly darker than the surrounding skin
  const c0 = Math.floor(Math.min(W, H) * 0.25), cx = W / 2, cy = H / 2
  let ring = 0, rn = 0
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (Math.abs(x - cx) > c0 * 1.6 || Math.abs(y - cy) > c0 * 1.6) { ring += g[y * W + x]; rn++ }
  }
  const skin = rn ? ring / rn : mean
  let dark = 0, cn = 0
  for (let y = Math.floor(cy - c0); y < cy + c0; y++) for (let x = Math.floor(cx - c0); x < cx + c0; x++) {
    if (g[y * W + x] < skin - 25) dark++
    cn++
  }
  const spot = cn ? dark / cn : 0
  const light = mean < 60 ? 'dark' : mean > 215 ? 'bright' : 'ok'
  const focus = sharp > 30 ? 'ok' : 'blurry'
  const distance = spot < 0.04 ? 'far' : spot > 0.6 ? 'close' : 'ok'
  return { mean, sharp, spot, light, focus, distance, ok: light === 'ok' && focus === 'ok' && distance === 'ok' }
}

export const HINTS = {
  light: { ok: 'Good light', dark: 'Too dark: move to daylight', bright: 'Too bright: avoid flash and glare' },
  focus: { ok: 'Sharp', blurry: 'Blurry: hold still or move back a little' },
  distance: { ok: 'Good distance', far: 'Move closer: spot in the middle', close: 'Too close: move back a little' },
}
