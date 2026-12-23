// The desktop app's ngrok link: started on the owner's fixed domain through the relay, reported online after the
// address answers, retried when ngrok stops, and a clear message when the authtoken is missing.
const assert = require('assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const http = require('http')
const { Tunnel } = require('./src/tunnel')

function fakeNgrok(dir, script) {
  const f = path.join(dir, 'ngrok')
  fs.writeFileSync(f, `#!/bin/sh\n${script}\n`)
  fs.chmodSync(f, 0o755)
  return f
}

;(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ngrok-'))
  // 1. starts and goes online at the fixed address
  const args = path.join(dir, 'args')
  const bin = fakeNgrok(dir, `echo "$@" > ${args}; echo 't=1 lvl=info msg="started tunnel" obj=tunnels name=command_line url=https://demo.ngrok-free.dev'; sleep 30`)
  const t = new Tunnel({ connect: 3000, probeWindow: 3000, probeGap: 100, watch: 60000, retry: 50 })
  t.probe = async (u) => u === 'https://demo.ngrok-free.dev'
  const seen = []
  t.on('status', (s) => seen.push(s.state))
  t.start({ port: 9999, sshPort: 7777, ngrok: { domain: 'demo.ngrok-free.dev', bin } })
  for (let i = 0; i < 50 && t.state !== 'on'; i++) await new Promise((r) => setTimeout(r, 100))
  assert.strictEqual(t.state, 'on')
  assert.strictEqual(t.url, 'https://demo.ngrok-free.dev')
  assert.strictEqual(t.protocol, 'ngrok')
  assert.match(fs.readFileSync(args, 'utf8'), /http --url=https:\/\/demo\.ngrok-free\.dev 127\.0\.0\.1:7777/)   // through the relay
  t.stop()

  // 2. missing authtoken: a clear message, no endless retries
  const bin2 = fakeNgrok(dir, `echo 't=1 lvl=eror msg="session closing" err="authentication failed: Usage of ngrok requires a verified account and authtoken. ERR_NGROK_4018"'; exit 1`)
  const t2 = new Tunnel({ connect: 3000, probeWindow: 1000, probeGap: 100, watch: 60000, retry: 50 })
  t2.start({ port: 9999, ngrok: { domain: 'demo.ngrok-free.dev', bin: bin2 } })
  for (let i = 0; i < 40 && !t2.ngrokOff; i++) await new Promise((r) => setTimeout(r, 100))
  assert.match(t2.ngrokOff, /authtoken/)            // set aside with a clear reason, then the free address is tried
  t2.stop()

  // 2b. ngrok free-plan limit reached: switches to the free Cloudflare address and goes online there
  const bin4 = fakeNgrok(dir, `echo 't=1 lvl=eror msg="session closed" err="Your account has exceeded its data transfer limit. ERR_NGROK_725"'; exit 1`)
  const cf = path.join(dir, 'cloudflared')
  fs.writeFileSync(cf, `#!/bin/sh\necho 'INF |  https://lucky-test-words.trycloudflare.com  |' >&2\necho 'INF Registered tunnel connection connIndex=0' >&2\nsleep 30\n`); fs.chmodSync(cf, 0o755)
  const t4 = new Tunnel({ connect: 3000, probeWindow: 3000, probeGap: 100, watch: 60000, retry: 50 })
  t4.probe = async (u) => u === 'https://lucky-test-words.trycloudflare.com'
  t4.start({ port: 9999, bin: cf, noSsh: true, ngrok: { domain: 'demo.ngrok-free.dev', bin: bin4 } })
  for (let i = 0; i < 60 && t4.state !== 'on'; i++) await new Promise((r) => setTimeout(r, 100))
  assert.match(t4.ngrokOff, /limit/)
  assert.strictEqual(t4.state, 'on')
  assert.strictEqual(t4.url, 'https://lucky-test-words.trycloudflare.com')
  t4.stop()

  // 3. ngrok not installed
  const t3 = new Tunnel({})
  t3.start({ port: 9999, ngrok: { domain: 'demo.ngrok-free.dev', bin: '/nonexistent/ngrok' } })
  await new Promise((r) => setTimeout(r, 200))
  assert.ok(['missing', 'error', 'starting'].includes(t3.state))
  t3.stop()
  fs.rmSync(dir, { recursive: true, force: true })
  console.log('ngrok tests passed')
  process.exit(0)
})().catch((e) => { console.error(e); process.exit(1) })
