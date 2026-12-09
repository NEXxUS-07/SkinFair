const assert = require('assert')
const { Tunnel } = require('./src/tunnel.js')
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
;(async () => {
  // 1. works: Online only after the public address answered
  let probes = 0
  const logs = []
  const a = new Tunnel({ probe: async () => (++probes >= 2), timings: { probeGap: 50 }, log: (t) => logs.push(t) })
  const seen = []; a.on('status', (s) => seen.push(s.state))
  a.start({ port: 8765, bin: './test/fake-cloudflared/cf-ok' })
  await wait(1200)
  assert.strictEqual(a.state, 'on', 'online after probe'); assert.ok(seen.includes('checking'))
  assert.ok(logs.join('').includes('--protocol auto --url http://127.0.0.1:8765'))
  a.stop(); assert.strictEqual(a.state, 'off')

  // 2. registered but the internet cannot reach it -> retried with other transports, then a clear error
  const b = new Tunnel({ probe: async () => false, timings: { probeWindow: 150, probeGap: 40, connect: 5000, retry: 300 } })
  const protos = []; b.on('status', (s) => s.protocol && protos.push(s.protocol))
  b.start({ port: 8765, bin: './test/fake-cloudflared/cf-ok', ssh: './test/fake-cloudflared/ssh-ok' })
  await wait(40000)
  assert.strictEqual(b.state, 'error'); assert.match(b.error, /port 7844/); assert.ok(protos.includes('ssh (localhost.run)'), 'tried the ssh fallback')
  assert.deepStrictEqual([...new Set(protos)].filter((x) => !x.startsWith('ssh')), ['auto', 'http2', 'quic'])
  b.stop()

  // 3. network blocks Cloudflare: never registers -> error with cloudflared's own message
  const c = new Tunnel({ probe: async () => true, timings: { connect: 300, retry: 200 } })
  c.start({ port: 8765, bin: './test/fake-cloudflared/cf-blocked', ssh: '/nonexistent/ssh' })
  await wait(30000)
  assert.strictEqual(c.state, 'error'); assert.match(c.detail, /connection refused|Failed to dial/)
  c.stop()
  // 3b. Cloudflare blocked, ssh fallback works -> online on the localhost.run address
  const s5 = new Tunnel({ probe: async (u) => /lhr\.life/.test(u), timings: { connect: 300, retry: 100, probeGap: 50 } })
  s5.start({ port: 8765, bin: './test/fake-cloudflared/cf-blocked', ssh: './test/fake-cloudflared/ssh-ok' })
  await wait(8000)
  assert.strictEqual(s5.state, 'on', 'online through the ssh fallback'); assert.match(s5.url, /lhr\.life/)
  s5.stop()
  // 4. Cloudflare rate limit (HTTP 429): no quick retries, no "port 7844" blame, waits and tries again by itself
  const runs = []
  const d = new Tunnel({ probe: async () => true, timings: { connect: 5000, rateWaitMin: 0.01 }, log: (t) => { if (/Requesting/.test(t)) runs.push(1) } })
  d.start({ port: 8765, bin: './test/fake-cloudflared/cf-429' })
  await wait(400)
  assert.strictEqual(d.state, 'starting'); assert.match(d.error, /HTTP 429/); assert.doesNotMatch(d.error, /7844|token/)
  await wait(1200)
  assert.ok(runs.length >= 2, 'retried after the pause')
  assert.notStrictEqual(d.state, 'error')
  d.stop()
  console.log('all tunnel tests passed;', 'states:', seen.join('>'), '| transports tried:', [...new Set(protos)].join(','), '| detail:', c.detail.slice(0, 90))
  process.exit(0)
})().catch((e) => { console.error('FAIL', e.message); process.exit(1) })
