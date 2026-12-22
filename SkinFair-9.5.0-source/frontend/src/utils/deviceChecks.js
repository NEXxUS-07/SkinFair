// 9.9 offline: the hair & scalp and wound checks running on this phone or computer, with no server.
// * scalp condition, wound type and wound severity: small heads (phone_extra_heads.onnx) on the DINOv2 photo
//   description the offline lesion check already computes (ml/train_phone_extra.py);
// * wound and spot outline: the same U-Net models as the server (wound_seg.onnx, lesion_seg.onnx), with the area,
//   longest length and wound-bed colours worked out here like ml/lesion_outline.py.
// The server adds what is not here: the bare/flaky scalp areas, the automatic scale and the saved healing chart.
import guide from '../data/care_guide.json'
import { ortModule, photoEmbedding, viewsAverage } from './quickcheck'

export const SCALP_CLASSES = Object.keys(guide.scalp)
export const WOUND_CLASSES = Object.keys(guide.wound)
export const SEVERITY = ['Mild', 'Moderate', 'Severe']
const SIZE = 224
const MEAN = [0.485, 0.456, 0.406]
const STD = [0.229, 0.224, 0.225]
const ENGINE_KEY = 'sf_engine'

/** Where the AI runs: 'auto' (the server, or this device when the server cannot be reached), 'device' or 'server'. */
export const getEngine = () => localStorage.getItem(ENGINE_KEY) || 'auto'
export const setEngine = (v) => localStorage.setItem(ENGINE_KEY, v)

const sessions = {}
async function open(name) {
  if (!sessions[name]) {
    sessions[name] = ortModule().then((ort) => ort.InferenceSession.create(`/models/${name}`, { executionProviders: ['wasm'], graphOptimizationLevel: 'all', logSeverityLevel: 3 }))
      .catch((e) => { delete sessions[name]; throw e })
  }
  return sessions[name]
}

/** Whether this app build has the offline check models (they are inside the Android app and the desktop app). */
export async function deviceAvailable() {
  try {
    const r = await fetch('/models/phone_extra_heads.onnx', { method: 'HEAD' })
    return r.ok
  } catch { return false }
}

const top = (p, names, k = 5) => names.map((name, j) => ({ name, probability: +p[j].toFixed(4) })).sort((a, b) => b.probability - a.probability).slice(0, k)

async function heads(file) {
  const { ort, embedding, photoType } = await photoEmbedding(file)
  const s = await open('phone_extra_heads.onnx')
  const out = await s.run({ embedding: new ort.Tensor('float32', embedding, [4, 768]) })
  return { out, photoType }
}

const withCare = (kind, name) => (guide[kind][name] ? { ...guide[kind][name], note: guide.note } : null)

export async function deviceScalp(file) {
  const t0 = performance.now()
  const { out, photoType } = await heads(file)
  const conditions = top(viewsAverage(out.scalp.data, SCALP_CLASSES.length), SCALP_CLASSES)
  const r = { conditions, image_type: photoType, on_device: true, care: withCare('scalp', conditions[0].name),
    low_confidence: conditions[0].probability < 0.45, ms: Math.round(performance.now() - t0),
    note: 'Checked on this device (offline). Bare and flaky areas are outlined when the server is connected. Decision support only.' }
  if (photoType === 'not_skin') r.warning = 'The photo does not look like skin or scalp; the result may be wrong.'
  else if (photoType === 'dermoscopic') r.warning = 'This looks like a close-up of a single spot, not the scalp. Use New analysis for moles and spots.'
  else if (r.low_confidence) r.warning = 'The AI is not sure: none of the scalp conditions clearly fits. Retake the photo or ask a doctor.'
  r.summary = `${conditions[0].name} (${Math.round(conditions[0].probability * 100)} %)`
  return r
}

// ---------------------------------------------------------------- outline on the device
async function pixels224(file) {
  const bmp = await createImageBitmap(file)
  const c = document.createElement('canvas')
  c.width = SIZE
  c.height = SIZE
  const g = c.getContext('2d', { willReadFrequently: true })
  g.imageSmoothingEnabled = true
  g.imageSmoothingQuality = 'high'
  g.drawImage(bmp, 0, 0, SIZE, SIZE)
  return { rgba: g.getImageData(0, 0, SIZE, SIZE).data, w: bmp.width, h: bmp.height }
}

async function maskOf(kind, rgba) {
  const ort = await ortModule()
  const n = SIZE * SIZE
  const x = new Float32Array(2 * 3 * n)
  for (let y = 0; y < SIZE; y++) {
    for (let xx = 0; xx < SIZE; xx++) {
      const i = (y * SIZE + xx) * 4
      for (let ch = 0; ch < 3; ch++) {
        const v = (rgba[i + ch] / 255 - MEAN[ch]) / STD[ch]
        x[ch * n + y * SIZE + xx] = v
        x[(3 + ch) * n + y * SIZE + (SIZE - 1 - xx)] = v      // mirrored copy
      }
    }
  }
  const s = await open(`${kind}_seg.onnx`)
  const o = (await s.run({ image: new ort.Tensor('float32', x, [2, 3, SIZE, SIZE]) })).logit.data
  const m = new Uint8Array(n)
  for (let y = 0; y < SIZE; y++) {
    for (let xx = 0; xx < SIZE; xx++) {
      const a = 1 / (1 + Math.exp(-o[y * SIZE + xx]))
      const b = 1 / (1 + Math.exp(-o[n + y * SIZE + (SIZE - 1 - xx)]))
      m[y * SIZE + xx] = (a + b) / 2 >= 0.5 ? 1 : 0
    }
  }
  return m
}

/** Keep one region (the largest, or for a spot the one nearest the middle) and fill its holes. */
export function mainRegion(m, keep = 'largest') {
  const n = SIZE * SIZE
  const lab = new Int32Array(n)
  const regions = []
  for (let i = 0; i < n; i++) {
    if (!m[i] || lab[i]) continue
    const id = regions.length + 1
    let count = 0
    let sx = 0
    let sy = 0
    const st = [i]
    lab[i] = id
    while (st.length) {
      const p = st.pop()
      count++
      const px = p % SIZE
      const py = (p / SIZE) | 0
      sx += px
      sy += py
      for (const q of [p - 1, p + 1, p - SIZE, p + SIZE]) {
        if (q < 0 || q >= n || (q % SIZE !== px && Math.abs((q % SIZE) - px) > 1)) continue
        if (m[q] && !lab[q]) { lab[q] = id; st.push(q) }
      }
    }
    regions.push({ id, count, cx: sx / count, cy: sy / count })
  }
  if (!regions.length) return m
  const big = Math.max(...regions.map((r) => r.count))
  const best = keep === 'largest' ? regions.find((r) => r.count === big)
    : regions.reduce((b, r) => { const sc = r.count / big - Math.hypot(r.cx - SIZE / 2, r.cy - SIZE / 2) / SIZE; return !b || sc > b.sc ? { ...r, sc } : b }, null)
  // fill holes: background reachable from the border stays background
  const out = new Uint8Array(n)
  for (let i = 0; i < n; i++) out[i] = lab[i] === best.id ? 1 : 0
  const seen = new Uint8Array(n)
  const st = []
  for (let k = 0; k < SIZE; k++) for (const p of [k, (SIZE - 1) * SIZE + k, k * SIZE, k * SIZE + SIZE - 1]) if (!out[p] && !seen[p]) { seen[p] = 1; st.push(p) }
  while (st.length) {
    const p = st.pop()
    const px = p % SIZE
    for (const q of [p - 1, p + 1, p - SIZE, p + SIZE]) {
      if (q < 0 || q >= n || (q % SIZE !== px && Math.abs((q % SIZE) - px) > 1)) continue
      if (!out[q] && !seen[q]) { seen[q] = 1; st.push(q) }
    }
  }
  for (let i = 0; i < n; i++) if (!out[i] && !seen[i]) out[i] = 1
  return out
}

/** Boundary of the region (Moore neighbour tracing), as [[x, y], ...] fractions of the photo. */
export function trace(m, maxPoints = 160) {
  const n = SIZE * SIZE
  let start = -1
  for (let i = 0; i < n; i++) if (m[i]) { start = i; break }
  if (start < 0) return []
  const at = (x, y) => (x >= 0 && y >= 0 && x < SIZE && y < SIZE ? m[y * SIZE + x] : 0)
  const dirs = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]]
  let x = start % SIZE
  let y = (start / SIZE) | 0
  const sx = x
  const sy = y
  let d = 7
  const pts = []
  for (let guard = 0; guard < 4 * n; guard++) {
    pts.push([x, y])
    let found = false
    for (let k = 0; k < 8; k++) {
      const nd = (d + 6 + k) % 8
      const [dx, dy] = dirs[nd]
      if (at(x + dx, y + dy)) { x += dx; y += dy; d = nd; found = true; break }
    }
    if (!found || (x === sx && y === sy)) break
  }
  const step = Math.max(1, Math.ceil(pts.length / maxPoints))
  return pts.filter((_, i) => i % step === 0).map(([px, py]) => [+((px + 0.5) / SIZE).toFixed(4), +((py + 0.5) / SIZE).toFixed(4)])
}

function measure(m, w, h, mmPerPx) {
  let count = 0
  for (let i = 0; i < m.length; i++) count += m[i]
  const sx = w / SIZE
  const sy = h / SIZE
  const poly = trace(m, 400).map(([fx, fy]) => [fx * w, fy * h])
  let dmax = 0
  for (let i = 0; i < poly.length; i++) for (let j = i + 1; j < poly.length; j++) dmax = Math.max(dmax, Math.hypot(poly[i][0] - poly[j][0], poly[i][1] - poly[j][1]))
  const area = { px: Math.round(count * sx * sy), fraction: +(count / (SIZE * SIZE)).toFixed(4) }
  const diameter = { px: +dmax.toFixed(1), fraction: +(dmax / Math.max(w, h)).toFixed(3) }
  if (mmPerPx) {
    area.cm2 = +((count * sx * sy * mmPerPx * mmPerPx) / 100).toFixed(2)
    diameter.mm = +(dmax * mmPerPx).toFixed(1)
  }
  return { area, diameter }
}

function tissue(rgba, m) {
  let red = 0
  let yellow = 0
  let black = 0
  let n = 0
  for (let i = 0; i < m.length; i++) {
    if (!m[i]) continue
    const r = rgba[i * 4] / 255
    const g = rgba[i * 4 + 1] / 255
    const b = rgba[i * 4 + 2] / 255
    const mx = Math.max(r, g, b)
    const mn = Math.min(r, g, b)
    const v = mx * 255
    const s = mx ? ((mx - mn) / mx) * 255 : 0
    let hue = 0
    if (mx !== mn) hue = mx === r ? ((g - b) / (mx - mn)) % 6 : mx === g ? (b - r) / (mx - mn) + 2 : (r - g) / (mx - mn) + 4
    hue = ((hue * 60 + 360) % 360) / 2          // OpenCV's 0-180 hue
    n++
    if (v < 60) black++
    else if ((hue <= 10 || hue >= 160) && s > 70) red++
    else if (hue > 10 && hue <= 35 && s > 50) yellow++
  }
  if (n < 20) return {}
  return { red: +(red / n).toFixed(3), yellow: +(yellow / n).toFixed(3), black: +(black / n).toFixed(3) }
}

/** Outline a wound (kind 'wound') or a spot (kind 'lesion') on the device. mmPerPx: mm per pixel of the photo. */
export async function deviceOutline(file, kind = 'wound', mmPerPx = null) {
  const { rgba, w, h } = await pixels224(file)
  const raw = await maskOf(kind, rgba)
  let any = 0
  for (let i = 0; i < raw.length; i++) any += raw[i]
  if (any < 20) return { found: false }
  const m = mainRegion(raw, kind === 'wound' ? 'largest' : 'central')
  const out = { found: true, outline: [trace(m)], ...measure(m, w, h, mmPerPx) }
  if (kind === 'wound') out.tissue = tissue(rgba, m)
  return out
}

export async function deviceWound(file, { mmPerPx = null } = {}) {
  const t0 = performance.now()
  const { out, photoType } = await heads(file)
  const types = top(viewsAverage(out.wound.data, WOUND_CLASSES.length), WOUND_CLASSES)
  const severity = top(viewsAverage(out.severity.data, 3), SEVERITY, 3)
  let outline = null
  try { outline = await deviceOutline(file, 'wound', mmPerPx) } catch { outline = null }
  const r = { types, severity, image_type: photoType, outline, on_device: true, scale: mmPerPx ? { mm_per_px: mmPerPx, method: 'tapped' } : null,
    urgent: 'Get medical help now if the wound has spreading redness, pus, a bad smell, fever, is very painful, deep, or a burn is larger than your palm or on the face, hands, feet or genitals.',
    care: withCare('wound', types[0].name), ms: Math.round(performance.now() - t0) }
  if (types[0].probability < 0.45) r.warning = `The AI is not sure what kind of wound this is (best guess ${Math.round(types[0].probability * 100)} %). Ask a nurse or doctor about the type.`
  else if (photoType === 'dermoscopic') r.warning = 'This looks like a close-up of a single spot, not a wound. Use New analysis for moles and spots.'
  const notes = [guide.severity[severity[0].name]]
  const t = outline?.tissue || {}
  if (t.black >= 0.1) notes.push(guide.tissue.black)
  else if (t.yellow >= 0.3) notes.push(guide.tissue.yellow)
  else if (t.red >= 0.6) notes.push(guide.tissue.red)
  r.care_notes = notes.filter(Boolean)
  return r
}

/** Is this error "the server could not be reached" (rather than a refusal from the server)? */
export const unreachable = (e) => !e?.response && (e?.code === 'ERR_NETWORK' || e?.code === 'ECONNABORTED' || /network|timeout|offline/i.test(String(e?.message || '')))
