// The latest analysis, shared between New Analysis and the Results page.
// The photo file and preview stay in memory only. The result itself is also kept on this device, so it survives a
// reload: on Android the system often restarts the app's page while the camera is open, and an everyday skin photo's
// result (with the pointer) is not stored on the server. The photo then comes back from the server (image_url).
const KEY = 'skinfair.last-result'
// Remove legacy persistent copies on upgrade.
try { Object.keys(localStorage).filter(k => k === KEY).forEach(k => localStorage.removeItem(k)) } catch { /* blocked */ }
function saved() {
  try { const v = JSON.parse(sessionStorage.getItem(KEY) || 'null'); return v && typeof v === 'object' ? v : null } catch { return null }
}
let last = { result: saved(), preview: null, file: null, meta: {} }
const subs = new Set()

export function getLast() { return last }

export function setLast(next) {
  // the previous photo is no longer shown anywhere: free its memory
  const old = last.preview
  if (old && 'preview' in next && next.preview !== old && String(old).startsWith('blob:')) {
    try { URL.revokeObjectURL(old) } catch { /* already freed */ }
  }
  last = { ...last, ...next }
  try {
    if (last.result?.id) sessionStorage.setItem('last-result-id', String(last.result.id))
    else if (!last.result) sessionStorage.removeItem('last-result-id')
    if (last.result) sessionStorage.setItem(KEY, JSON.stringify(last.result))
    else sessionStorage.removeItem(KEY)
  } catch { /* storage blocked or full */ }
  subs.forEach((f) => f(last))
}

export function lastId() {
  try { return sessionStorage.getItem('last-result-id') } catch { return null }
}

export function subscribe(f) { subs.add(f); return () => subs.delete(f) }

/** Signing out: the result belongs to this account only. */
export function forgetLast() {
  last = { result: null, preview: null, file: null, meta: {} }
  try { sessionStorage.removeItem(KEY); sessionStorage.removeItem('last-result-id') } catch { /* ignore */ }
  subs.forEach((f) => f(last))
}

/** The photo of the last result as a file again (from memory, or downloaded from the server after a restart). */
export async function lastFile(mediaUrl) {
  if (last.file) return last.file
  const url = last.result?.image_url
  if (!url) return null
  try {
    const r = await fetch(mediaUrl(url), { cache: 'no-store' })
    if (!r.ok) return null
    const b = await r.blob()
    const f = new File([b], 'photo.jpg', { type: b.type || 'image/jpeg' })
    last = { ...last, file: f }
    return f
  } catch { return null }
}
