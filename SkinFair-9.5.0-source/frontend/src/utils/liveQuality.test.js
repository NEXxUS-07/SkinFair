import { describe, expect, it } from 'vitest'
import { frameQuality } from './liveQuality'

const W = 128, H = 96
function frame(fn) {
  const d = new Uint8ClampedArray(W * H * 4)
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const v = fn(x, y); const i = (y * W + x) * 4; d[i] = d[i + 1] = d[i + 2] = v; d[i + 3] = 255 }
  return d
}
const noise = (x, y) => ((x * 31 + y * 17) % 7) * 9

describe('live photo helper', () => {
  it('says good for a sharp, lit, centred spot', () => {
    const q = frameQuality(frame((x, y) => (Math.hypot(x - 64, y - 48) < 14 ? 60 : 170) + noise(x, y)), W, H)
    expect(q).toMatchObject({ light: 'ok', focus: 'ok', distance: 'ok', ok: true })
  })
  it('flags a dark frame', () => expect(frameQuality(frame(() => 20), W, H).light).toBe('dark'))
  it('flags blur and a missing spot', () => {
    const q = frameQuality(frame(() => 150), W, H)
    expect(q.focus).toBe('blurry'); expect(q.distance).toBe('far')
  })
})
