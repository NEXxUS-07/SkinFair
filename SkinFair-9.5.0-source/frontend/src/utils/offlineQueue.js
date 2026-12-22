/** Photos taken without a connection wait on this device (IndexedDB) and are analysed when the connection is back. */
const DB = 'skinfair-offline'
const STORE = 'photos'
const listeners = new Set()

function open() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1)
    r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: 'id' })
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error)
  })
}
async function tx(mode, fn) {
  const db = await open()
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode)
    const out = fn(t.objectStore(STORE))
    t.oncomplete = () => { db.close(); resolve(out?.result ?? out) }
    t.onerror = () => { db.close(); reject(t.error) }
  })
}
const changed = () => count().then((n) => listeners.forEach((f) => f(n))).catch(() => {})

/** Is this error "no connection" (as opposed to the server refusing the photo)? */
export const isOffline = (e) => (typeof navigator !== 'undefined' && navigator.onLine === false) || (!!e && !e.response && (e.code === 'ERR_NETWORK' || e.code === 'ECONNABORTED' || /network/i.test(e.message || '')))

/** kind: 'predict' (New analysis), 'scalp' or 'wound' (9.10: the checks done on the phone are saved on the server too). */
export async function enqueue(file, meta = {}, kind = 'predict') {
  const item = { id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, blob: file, name: file.name || 'photo.jpg', type: file.type || 'image/jpeg', meta, kind, at: Date.now() }
  await tx('readwrite', (s) => s.put(item))
  changed()
  return item.id
}
export const list = () => tx('readonly', (s) => s.getAll())
export const remove = async (id) => { await tx('readwrite', (s) => s.delete(id)); changed() }
export const count = () => tx('readonly', (s) => s.count())
export function onQueueChange(f) { listeners.add(f); return () => listeners.delete(f) }
