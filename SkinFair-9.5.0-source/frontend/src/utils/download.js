import { isNative } from './native'

const toBase64 = (blob) => new Promise((resolve, reject) => {
  const r = new FileReader()
  r.onload = () => resolve(String(r.result).split(',')[1])
  r.onerror = reject
  r.readAsDataURL(blob)
})

/** Save a file: browser and desktop app download it directly; the phone app saves it to Documents/SkinFair and then
 *  offers the share sheet (open, WhatsApp, Drive, e-mail …). Resolves to a short description of where it went. */
export async function saveFile(blob, filename) {
  if (isNative) {
    const { Filesystem, Directory } = await import('@capacitor/filesystem')
    const data = await toBase64(blob)
    let uri
    let where
    try {
      uri = (await Filesystem.writeFile({ path: `SkinFair/${filename}`, data, directory: Directory.Documents, recursive: true })).uri
      where = `Documents/SkinFair/${filename}`
    } catch {
      uri = (await Filesystem.writeFile({ path: filename, data, directory: Directory.Cache })).uri
      where = filename
    }
    try {
      const { Share } = await import('@capacitor/share')
      await Share.share({ title: filename, files: [uri], dialogTitle: 'Open or share the report' })
    } catch { /* closed the share sheet: the file is saved anyway */ }
    return where
  }
  const url = URL.createObjectURL(blob)
  const a = Object.assign(document.createElement('a'), { href: url, download: filename })
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 30000)
  return filename
}
