// A WebView <img> cannot set a bearer header. Keep short-lived, path-specific
// tickets in memory only, separate from saved reports and offline JSON.
const tickets = new Map()
const privatePath = /^\/static\/(uploads|explanations)\/[\w-]+\.(jpg|jpeg|png)$/

export function mediaPaths(data, found = new Set()) {
  if (typeof data === 'string' && privatePath.test(data)) found.add(data)
  else if (Array.isArray(data)) data.forEach(item => mediaPaths(item, found))
  else if (data && Object.getPrototypeOf(data) === Object.prototype) {
    Object.values(data).forEach(item => mediaPaths(item, found))
  }
  return found
}

export async function prepareMedia(data, api, server) {
  const paths = [...mediaPaths(data)]
  for (let i = 0; i < paths.length; i += 128) {
    const reply = await api.post('/media/tickets', { paths: paths.slice(i, i+128) })
    for (const [path, signed] of Object.entries(reply.data)) {
      if (!signed.startsWith(path + '?ticket=')) continue
      tickets.set(server + path, { signed, until: Date.now() + 590000 })
      if (tickets.size > 1024) tickets.delete(tickets.keys().next().value)
    }
  }
}

export function signedPath(server, path) {
  const entry = tickets.get(server + path)
  return entry && Date.now() < entry.until ? entry.signed : path
}

export function clearMedia() { tickets.clear() }
