// 10.0 recent items: pages and records this person opened lately, on this device, kept per account and
// cleared on sign-out.
const KEY = (uid) => `sf_recent_${uid || 'anon'}`
const MAX = 8

export function getRecents(uid) {
  try { return JSON.parse(localStorage.getItem(KEY(uid)) || '[]') } catch { return [] }
}

export function addRecent(uid, item) {
  if (!uid || !item?.to || !item.label) return
  try {
    const list = getRecents(uid).filter((x) => x.to !== item.to)
    list.unshift({ to: item.to, label: item.label, kind: item.kind || 'page', at: Date.now() })
    localStorage.setItem(KEY(uid), JSON.stringify(list.slice(0, MAX)))
    window.dispatchEvent(new Event('sf-recents'))
  } catch { /* storage full or private mode */ }
}

export function clearAllRecents() {
  try { Object.keys(localStorage).filter((k) => k.startsWith('sf_recent_')).forEach((k) => localStorage.removeItem(k)) } catch { /* ignore */ }
}

export function clearRecents(uid) {
  try { localStorage.removeItem(KEY(uid)); window.dispatchEvent(new Event('sf-recents')) } catch { /* ignore */ }
}
