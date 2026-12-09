/**
 * Client-side image quality check before upload.
 * Returns { score 0..1, checks: [{key,label,ok,value,hint}] } using a 256px grayscale copy:
 *  - resolution  (shorter side >= 224 px)
 *  - brightness  (mean luminance in a sensible range)
 *  - contrast    (luminance std-dev)
 *  - sharpness   (variance of the Laplacian; low = blurry / out of focus)
 */
export async function assessImage(file) {
  const url = URL.createObjectURL(file)
  try {
    const img = await new Promise((res, rej) => {
      const i = new Image()
      i.onload = () => res(i)
      i.onerror = rej
      i.src = url
    })
    const W = 256
    const H = Math.max(1, Math.round((img.height / img.width) * W))
    const c = document.createElement('canvas')
    c.width = W
    c.height = H
    const ctx = c.getContext('2d', { willReadFrequently: true })
    ctx.drawImage(img, 0, 0, W, H)
    const d = ctx.getImageData(0, 0, W, H).data
    const g = new Float32Array(W * H)
    let sum = 0
    for (let i = 0; i < W * H; i++) {
      const v = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2]
      g[i] = v
      sum += v
    }
    const mean = sum / g.length
    let varSum = 0
    for (let i = 0; i < g.length; i++) varSum += (g[i] - mean) ** 2
    const std = Math.sqrt(varSum / g.length)
    let lapSum = 0
    let lapSq = 0
    let n = 0
    for (let y = 1; y < H - 1; y++) {
      for (let x = 1; x < W - 1; x++) {
        const i = y * W + x
        const l = g[i - 1] + g[i + 1] + g[i - W] + g[i + W] - 4 * g[i]
        lapSum += l
        lapSq += l * l
        n++
      }
    }
    const lapVar = lapSq / n - (lapSum / n) ** 2
    const minSide = Math.min(img.width, img.height)

    const checks = [
      { key: 'res', label: 'Resolution', ok: minSide >= 224, value: `${img.width}×${img.height}`, hint: 'Use an image at least 224 px on the shorter side.' },
      { key: 'bright', label: 'Exposure', ok: mean > 45 && mean < 225, value: `${Math.round((mean / 255) * 100)}%`, hint: mean <= 45 ? 'Image looks too dark.' : 'Image looks over-exposed.' },
      { key: 'contrast', label: 'Contrast', ok: std > 12, value: std.toFixed(0), hint: 'Very low contrast — lesion may be hard to see.' },
      { key: 'sharp', label: 'Sharpness', ok: lapVar > 18, value: lapVar.toFixed(0), hint: 'Image looks blurry or out of focus.' },
    ]
    const score = checks.filter((c2) => c2.ok).length / checks.length
    return { score, checks, width: img.width, height: img.height }
  } finally {
    URL.revokeObjectURL(url)
  }
}

/**
 * Phone cameras give large photos (and sometimes PNGs or >10 MB files). Shrink anything big to a JPEG whose
 * longer side is at most `max` px, so the upload is quick and is never refused for size. Small files pass through.
 */
export async function shrinkImage(file, { max = 2048, limit = 4 * 1024 * 1024 } = {}) {
  if (file.size <= limit && /jpe?g|png/.test(file.type)) return file
  const url = URL.createObjectURL(file)
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url })
    const k = Math.min(1, max / Math.max(img.width, img.height))
    const c = document.createElement('canvas')
    c.width = Math.round(img.width * k)
    c.height = Math.round(img.height * k)
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height)
    const blob = await new Promise((res) => c.toBlob(res, 'image/jpeg', 0.92))
    if (!blob) return file
    return new File([blob], (file.name || 'photo').replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' })
  } catch {
    return file // not decodable here (e.g. HEIC): let the server answer
  } finally { URL.revokeObjectURL(url) }
}
