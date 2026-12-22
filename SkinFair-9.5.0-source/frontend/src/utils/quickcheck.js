// Offline analysis on the phone: the app's two image models running on the device with ONNX Runtime Web:
// EfficientNet-B0 (16 MB) and DINOv2 (int8, 24 MB), mixed half and half, with a small extra weight for melanoma
// (both chosen on the 1,503 validation photos only). Same preparation as the server (resize to 256 then 224,
// ImageNet normalisation) and the same 4 views (original, horizontal flip, vertical flip, both) averaged.
// It does not include the CLIP and PanDerm models or the "not sure" checks of the full analysis.
// Measured once on the 1,503 held-out HAM10000 test photos: accuracy 85.6%, balanced accuracy 72.2%,
// melanoma recall 72.3% (EfficientNet alone: 85.2% / 70.1% / 63.9%).
export const QUICK_METRICS = { accuracy: 0.856, balanced_accuracy: 0.722, melanoma_recall: 0.723 }
const MIX = 0.5            // EfficientNet share (DINOv2 gets the rest)
const MEL_BIAS = 0.4       // added to melanoma's log-probability
export const QUICK_CLASSES = ['akiec', 'bcc', 'bkl', 'df', 'mel', 'nv', 'vasc']
const MEAN = [0.485, 0.456, 0.406]
const STD = [0.229, 0.224, 0.225]
const SIZE = 224

// Everyday skin photos (24 conditions): the same DINOv2 also gives a 768-number description of the photo, and two small
// heads on it say what kind of photo it is (dermoscopy / skin photo / not skin) and which condition it looks like
// (ml/train_phone_skin.py). Older app builds without these files keep the lesion-only check.
export const SKIN_CLASSES = ["Acne and Rosacea", "Actinic Keratosis, BCC and other Malignant Lesions", "Atopic Dermatitis", "Bullous Disease", "Cellulitis, Impetigo and other Bacterial Infections", "Eczema", "Exanthems and Drug Eruptions", "Hair Loss (Alopecia) and other Hair Diseases", "Herpes, HPV and other STDs", "Light Diseases and Disorders of Pigmentation", "Lupus and other Connective Tissue Diseases", "Melanoma, Nevi and Moles", "Nail Fungus and other Nail Disease", "Poison Ivy and other Contact Dermatitis", "Psoriasis, Lichen Planus and related", "Scabies, Lyme Disease and other Infestations/Bites", "Seborrheic Keratoses and other Benign Tumors", "Systemic Disease", "Tinea, Ringworm, Candidiasis (Fungal)", "Urticaria (Hives)", "Vascular Tumors", "Vasculitis", "Warts, Molluscum and other Viral Infections", "Healthy skin"]
export const PHOTO_TYPES = ['dermoscopic', 'skin_photo', 'not_skin']
export const SKIN_METRICS = { balanced_accuracy: 0.638, accuracy: 0.703, top3_accuracy: 0.866, full_balanced_accuracy: 0.722 }

let sessionPromise = null
let dinoPromise = null
let headsPromise = null

async function ortModule() {
  const ort = await import('onnxruntime-web/wasm')
  ort.env.logLevel = 'error' // no CPU-detection warnings in the console
  ort.env.wasm.numThreads = 1 // no SharedArrayBuffer inside the app's web view
  return ort
}
const open = (ort, url) => ort.InferenceSession.create(url, { executionProviders: ['wasm'], graphOptimizationLevel: 'all', logSeverityLevel: 3 })

async function session() {
  if (!sessionPromise) {
    sessionPromise = ortModule().then(async (ort) => ({ ort, s: await open(ort, '/models/effnet.onnx') }))
      .catch((e) => { sessionPromise = null; throw e })
  }
  return sessionPromise
}
// the second model: optional (an older app or a failed load falls back to EfficientNet alone). The two-output version
// (lesion scores + photo description) comes first; the lesion-only one is the fallback.
async function dinoSession() {
  if (!dinoPromise) {
    dinoPromise = ortModule().then(async (ort) => {
      try { return { s: await open(ort, '/models/dino_dual_int8.onnx'), dual: true } } catch { /* older build */ }
      return { s: await open(ort, '/models/dino_int8.onnx'), dual: false }
    }).catch(() => null)
  }
  return dinoPromise
}
async function headsSession() {
  if (!headsPromise) headsPromise = ortModule().then((ort) => open(ort, '/models/phone_heads.onnx')).catch(() => null)
  return headsPromise
}

/** 9.9: the DINOv2 description of a photo (4 views x 768) and its photo type, for the offline scalp and wound checks. */
export async function photoEmbedding(file) {
  const bitmap = await createImageBitmap(file)
  const data = tensorData(pixels(bitmap))
  const d = await dinoSession()
  if (!d?.dual) throw new Error('The offline model is not in this app build')
  const ort = await ortModule()
  const out = await d.s.run({ input: new ort.Tensor('float32', data, [4, 3, SIZE, SIZE]) })
  let photoType = null
  const heads = await headsSession()
  if (heads) {
    const h = await heads.run({ embedding: new ort.Tensor('float32', out.embedding.data, [4, 768]) })
    const type = viewsAverage(h.photo_type.data, PHOTO_TYPES.length)
    photoType = PHOTO_TYPES[type.indexOf(Math.max(...type))]
  }
  return { ort, embedding: out.embedding.data, photoType }
}
export { ortModule, viewsAverage }

/** Start loading the models in the background (about 40 MB, from inside the app). */
export const warmUp = () => { session().catch(() => {}); dinoSession(); headsSession() }

function pixels(bitmap) {
  // two-step resize like the server: 256 px (smooth), then 224 px
  const a = document.createElement('canvas')
  a.width = 256
  a.height = 256
  const ca = a.getContext('2d')
  ca.imageSmoothingEnabled = true
  ca.imageSmoothingQuality = 'high'
  ca.drawImage(bitmap, 0, 0, 256, 256)
  const b = document.createElement('canvas')
  b.width = SIZE
  b.height = SIZE
  const cb = b.getContext('2d', { willReadFrequently: true })
  cb.imageSmoothingEnabled = true
  cb.imageSmoothingQuality = 'high'
  cb.drawImage(a, 0, 0, SIZE, SIZE)
  return cb.getImageData(0, 0, SIZE, SIZE).data
}

function tensorData(rgba) {
  const n = SIZE * SIZE
  const out = new Float32Array(4 * 3 * n)
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const i = (y * SIZE + x) * 4
      for (let c = 0; c < 3; c++) {
        const v = (rgba[i + c] / 255 - MEAN[c]) / STD[c]
        const fx = SIZE - 1 - x
        const fy = SIZE - 1 - y
        out[(0 * 3 + c) * n + y * SIZE + x] = v // original
        out[(1 * 3 + c) * n + y * SIZE + fx] = v // horizontal flip
        out[(2 * 3 + c) * n + fy * SIZE + x] = v // vertical flip
        out[(3 * 3 + c) * n + fy * SIZE + fx] = v // both
      }
    }
  }
  return out
}

function viewsAverage(logits, k) {
  const avg = new Array(k).fill(0)
  for (let v = 0; v < 4; v++) {
    const row = Array.from(logits.slice(v * k, v * k + k))
    const m = Math.max(...row)
    const e = row.map((z) => Math.exp(z - m))
    const sum = e.reduce((a, b) => a + b, 0)
    e.forEach((p, j) => { avg[j] += p / sum / 4 })
  }
  return avg
}

/** Check an image File/Blob on the device.
 *  Lesion (dermoscopy): {kind: 'lesion', scores: {class: p}, top, confidence, ms, models}
 *  Everyday skin photo: {kind: 'skin', conditions: [{name, probability}] (top 5), photoType, ms, models}
 *  Not skin: {kind: 'not_skin', photoType, ms, models} */
export async function quickCheck(file) {
  const t0 = performance.now()
  const bitmap = await createImageBitmap(file)
  const data = tensorData(pixels(bitmap))
  const k = QUICK_CLASSES.length
  const d = await dinoSession()
  const ort = await ortModule()
  const input = () => new ort.Tensor('float32', data, [4, 3, SIZE, SIZE])
  let member = null
  if (d) {
    try {
      const out = await d.s.run({ input: input() })
      member = viewsAverage(out.logits?.data || out[d.s.outputNames[0]].data, k)
      const heads = d.dual && out.embedding ? await headsSession() : null
      if (heads) {
        const h = await heads.run({ embedding: new ort.Tensor('float32', out.embedding.data, [4, 768]) })
        const type = viewsAverage(h.photo_type.data, PHOTO_TYPES.length)
        const kind = PHOTO_TYPES[type.indexOf(Math.max(...type))]
        const photoType = Object.fromEntries(PHOTO_TYPES.map((c, j) => [c, type[j]]))
        if (kind === 'not_skin') return { kind: 'not_skin', photoType, ms: Math.round(performance.now() - t0), models: 2 }
        if (kind === 'skin_photo') {
          const p = viewsAverage(h.conditions.data, SKIN_CLASSES.length)
          const conditions = SKIN_CLASSES.map((name, j) => ({ name, probability: p[j] })).sort((a, b) => b.probability - a.probability).slice(0, 5)
          return { kind: 'skin', conditions, photoType, ms: Math.round(performance.now() - t0), models: 2 }
        }
      }
    } catch { member = null /* EfficientNet alone */ }
  }
  const { s } = await session()
  const main = viewsAverage((await s.run({ input: input() }))[s.outputNames[0]].data, k)
  let p = main
  let models = 1
  if (member) {
    const mel = QUICK_CLASSES.indexOf('mel')
    const z = main.map((m, j) => Math.log(Math.max(1e-8, m * MIX + member[j] * (1 - MIX))) + (j === mel ? MEL_BIAS : 0))
    const mx = Math.max(...z)
    const e = z.map((v) => Math.exp(v - mx))
    const sum = e.reduce((a, b) => a + b, 0)
    p = e.map((v) => v / sum)
    models = 2
  }
  const scores = Object.fromEntries(QUICK_CLASSES.map((c, j) => [c, p[j]]))
  const top = QUICK_CLASSES[p.indexOf(Math.max(...p))]
  return { kind: 'lesion', scores, top, confidence: Math.max(...p), ms: Math.round(performance.now() - t0), models }
}
