/** Phone photos are often 12+ megapixels (5–10 MB): shrink them before upload so analysis is fast and does not time
 *  out on mobile data, and straighten them (EXIF rotation). The model works at 224–384 px, so nothing is lost. */
const MAX_SIDE = 2048

export async function prepareImage(file) {
  try {
    if (!(file instanceof Blob) || !/^image\/(jpeg|png|webp|heic|heif)/i.test(file.type || 'image/jpeg')) return file
    if (file.size < 1.5e6) return file
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' })
    const scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height))
    const w = Math.round(bmp.width * scale), h = Math.round(bmp.height * scale)
    const c = document.createElement('canvas')
    c.width = w; c.height = h
    c.getContext('2d').drawImage(bmp, 0, 0, w, h)
    bmp.close?.()
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.92))
    if (!blob) return file
    const name = (file.name || 'photo').replace(/\.\w+$/, '') + '.jpg'
    return new File([blob], name, { type: 'image/jpeg', lastModified: Date.now() })
  } catch {
    return file   // decoding failed (unusual format): send the original, the server checks it
  }
}
