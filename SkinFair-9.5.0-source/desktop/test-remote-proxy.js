// The ssh backup link's relay marks every request as internet traffic and cannot be spoofed.
const assert = require('assert')
const http = require('http')
const { startRemoteProxy } = require('./src/remote-proxy')
;(async () => {
  const seen = []
  const target = http.createServer((req, res) => { seen.push(req.headers['cf-connecting-ip']); res.end('ok') })
  await new Promise((r) => target.listen(0, '127.0.0.1', r))
  const proxy = await startRemoteProxy(target.address().port)
  const get = (headers) => new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port: proxy.port, path: '/api/health', headers }, (r) => { let b = ''; r.on('data', (d) => { b += d }); r.on('end', () => resolve(b)) }).on('error', reject)
  })
  assert.strictEqual(await get({ 'x-forwarded-for': '203.0.113.7, 10.0.0.1' }), 'ok')
  await get({ 'cf-connecting-ip': '127.0.0.1' })     // a spoofed header is replaced
  assert.deepStrictEqual(seen, ['203.0.113.7', 'internet'])
  proxy.close(); target.close()
  console.log('remote proxy tests passed')
})().catch((e) => { console.error('FAIL', e.message); process.exit(1) })
