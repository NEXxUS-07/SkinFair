// Local relay for the ssh backup link: listens on 127.0.0.1 (random port) and forwards to the SkinFair server,
// marking every request as coming from the internet (cf-connecting-ip, as Cloudflare does), so the server applies
// its internet rules (rate limits, no first-time setup) instead of trusting it as the desktop window itself.
const http = require('http')
const net = require('net')

function remoteIp(req) {
  const xf = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim()
  return (net.isIP(xf) ? xf : '') || 'internet'
}

function startRemoteProxy(targetPort) {
  const clean = (req) => {
    const h = { ...req.headers }
    delete h['cf-connecting-ip']
    h['cf-connecting-ip'] = remoteIp(req)
    return h
  }
  const server = http.createServer((req, res) => {
    const up = http.request({ host: '127.0.0.1', port: targetPort, method: req.method, path: req.url, headers: clean(req) }, (r) => {
      res.writeHead(r.statusCode || 502, r.headers)
      r.pipe(res)
    })
    up.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end() })
    req.pipe(up)
  })
  server.on('upgrade', (req, socket, head) => {   // websockets (live updates)
    const up = net.connect(targetPort, '127.0.0.1', () => {
      const h = clean(req)
      up.write(`${req.method} ${req.url} HTTP/1.1\r\n${Object.entries(h).map(([k, v]) => `${k}: ${v}`).join('\r\n')}\r\n\r\n`)
      if (head?.length) up.write(head)
      up.pipe(socket); socket.pipe(up)
    })
    const end = () => { up.destroy(); socket.destroy() }
    up.on('error', end); socket.on('error', end)
  })
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => resolve({ port: server.address().port, close: () => server.close() }))
  })
}

module.exports = { startRemoteProxy, remoteIp }
