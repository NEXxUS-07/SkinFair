// "Let my phone connect from anywhere": an encrypted Cloudflare Tunnel from this computer to the internet, so the
// phone app works on mobile data too. Uses the user's own cloudflared program (Arch: `sudo pacman -S cloudflared`).
//  - quick tunnel (default): no account, a random https://….trycloudflare.com address that changes on restart
//  - permanent: a tunnel token + host name from the user's free Cloudflare account (address never changes)
// The SkinFair server stays bound to 127.0.0.1; only cloudflared talks to it.
//
// "Online" is reported only after the public address has really answered (the app fetches its own
// https://…/api/health over the internet). If Cloudflare cannot be reached the tunnel is restarted with the other
// transport (QUIC over UDP 7844 / HTTP2 over TCP 7844); while online it is re-checked every minute.
const { spawn } = require('child_process')
const { EventEmitter } = require('events')
const fs = require('fs')
const https = require('https')
const os = require('os')
const path = require('path')

const QUICK_URL = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/i
const REGISTERED = /Registered tunnel connection|Connection [0-9a-f-]+ registered/i
const PROTOCOLS = ['auto', 'http2', 'quic']
// fallback when Cloudflare cannot be reached (or cloudflared is not installed): an https address over plain ssh
// (localhost.run, no account, port 22 which almost every network allows). The server still listens on 127.0.0.1.
const SSH_URL = /https:\/\/[a-z0-9-]+\.(?:lhr\.life|localhost\.run)/i
// ngrok with the owner's fixed domain (free ngrok account): https://<name>.ngrok-free.dev, never changes
const NGROK_STARTED = /started tunnel|url=https:\/\/|msg="?client session established/i
const CONNECT_TIMEOUT_MS = 35000
const PROBE_WINDOW_MS = 120000     // a new quick-tunnel name can take a little while to resolve everywhere
const WATCH_EVERY_MS = 60000

function findCloudflared(extra = []) { return findBin('cloudflared', extra) }

function findBin(base, extra = []) {
  const name = process.platform === 'win32' ? `${base}.exe` : base
  const dirs = [...extra, ...(process.env.PATH || '').split(path.delimiter), '/usr/bin', '/usr/local/bin', '/opt/homebrew/bin',
    path.join(os.homedir(), '.local', 'bin'), path.join(os.homedir(), 'bin'), 'C:\\Windows\\System32\\OpenSSH']
  for (const d of dirs) {
    if (!d) continue
    const f = path.join(d, name)
    try { fs.accessSync(f, fs.constants.X_OK); return f } catch { /* not here */ }
  }
  return null
}

/** GET <url>/api/health over the internet; resolves true on HTTP 200. ``ip`` connects to that address directly. */
function getHealth(url, timeoutMs, ip) {
  return new Promise((resolve) => {
    const host = new URL(url).hostname
    const opts = { timeout: timeoutMs, servername: host, headers: { 'User-Agent': 'SkinFair-tunnel-check', Host: host } }
    if (ip) opts.lookup = (_h, o, cb) => (o && o.all ? cb(null, [{ address: ip, family: 4 }]) : cb(null, ip, 4))
    const req = https.get(`${url}/api/health`, opts, (res) => { res.resume(); resolve(res.statusCode === 200) })
    req.on('timeout', () => { req.destroy(); resolve(false) })
    req.on('error', () => resolve(false))
  })
}

/** A new trycloudflare name is often "not found" for a while on this computer's own DNS (many Linux resolvers
 *  cache that answer for minutes), although phones resolve it fine. So the address is also looked up with public
 *  DNS-over-HTTPS (Cloudflare, then Google) and tested on that IP address directly. */
async function dohLookup(host) {
  for (const base of ['https://cloudflare-dns.com/dns-query', 'https://dns.google/resolve']) {
    try {
      const body = await new Promise((resolve, reject) => {
        const req = https.get(`${base}?name=${encodeURIComponent(host)}&type=A`, { timeout: 6000, headers: { accept: 'application/dns-json' } }, (res) => {
          let d = ''; res.on('data', (c) => { d += c }); res.on('end', () => resolve(d))
        })
        req.on('timeout', () => { req.destroy(); reject(new Error('timeout')) })
        req.on('error', reject)
      })
      const ip = (JSON.parse(body).Answer || []).find((a) => a.type === 1)?.data
      if (ip) return ip
    } catch { /* try the next one */ }
  }
  return null
}

async function httpsProbe(url, timeoutMs = 10000) {
  if (await getHealth(url, timeoutMs)) return true
  const ip = await dohLookup(new URL(url).hostname)
  return ip ? getHealth(url, timeoutMs, ip) : false
}

// ngrok free-plan limits: data transfer, sessions, connections, requests, endpoints
const NGROK_LIMIT = /ERR_NGROK_(108|725|726|727|728|734|736|8012|8013)\b|exceeded (its|the|your) .*limit|limit (has been )?reached|rate limit/i

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

class Tunnel extends EventEmitter {
  constructor({ log, probe, timings } = {}) {
    super()
    this.log = log || (() => {})
    this.probe = probe || httpsProbe
    this.t = { connect: CONNECT_TIMEOUT_MS, probeWindow: PROBE_WINDOW_MS, watch: WATCH_EVERY_MS, probeGap: 3000, ...timings }
    this.state = 'off'      // off | missing | starting | checking | on | error
    this.url = ''
    this.error = ''
    this.detail = ''         // last error line from cloudflared, shown to the user
    this.protocol = ''
    this.proc = null
    this.wanted = null
    this.gen = 0
  }

  status() { return { state: this.state, url: this.url, error: this.error, detail: this.detail, protocol: this.protocol } }

  set(s) { Object.assign(this, s); this.emit('status', this.status()) }

  start(opts) {
    this.stop()
    this.wanted = { ...opts }
    this.attempt = 0
    this.viaSsh = false
    this.ngrokOff = ''      // why ngrok was set aside for this run (limit reached, keeps failing): Cloudflare/ssh instead
    this.launch()
  }

  /** ngrok cannot be used now (free-plan limit reached, or it keeps failing): carry on with the free Cloudflare
   *  address (or ssh) so the phone can still connect, instead of stopping. Tried again on the next start. */
  dropNgrok(gen, why) {
    if (gen !== this.gen) return
    this.kill()
    this.ngrokOff = why
    this.attempt = 0
    this.log(`ngrok set aside: ${why}`)
    this.set({ state: 'starting', url: '', error: `${why} Switching to a free Cloudflare address…` })
    this.launch()
  }

  /** "Check again" from the UI: restart from the first transport. */
  retry() { if (this.wanted) this.start(this.wanted) }

  launch() {
    const gen = ++this.gen
    if (this.wanted.ngrok?.domain && !this.ngrokOff) return this.launchNgrok(gen)
    const { port, token = '', hostname = '', bin = null } = this.wanted
    const exe = bin || findCloudflared()
    if (!exe || this.viaSsh) {
      if (!token && this.launchSsh(gen)) return
      if (!exe) return this.set({ state: 'missing', url: '', error: 'cloudflared is not installed on this computer.', detail: '' })
      this.viaSsh = false   // no ssh on this computer: keep trying Cloudflare
    }
    const named = !!token
    const protocol = PROTOCOLS[this.attempt % PROTOCOLS.length]
    const base = ['tunnel', '--no-autoupdate', '--protocol', protocol]
    const args = named ? [...base, 'run', '--token', token] : [...base, '--url', `http://127.0.0.1:${port}`]
    const fixed = named && hostname ? `https://${hostname.replace(/^https?:\/\//, '').replace(/\/.*$/, '')}` : ''
    this.set({ state: 'starting', url: fixed, error: '', protocol })
    this.registered = false
    this.rateLimited = false
    let p
    try {
      p = spawn(exe, args, { windowsHide: true })
    } catch (e) {
      return this.set({ state: 'error', error: `Could not start cloudflared: ${e.message}` })
    }
    this.proc = p
    const onText = (buf) => {
      if (gen !== this.gen) return
      const text = buf.toString()
      this.log(text.replace(/--token\s+\S+/g, '--token ***'))
      const m = !named && text.match(QUICK_URL)
      if (m && !this.url) this.set({ url: m[0] })
      if (REGISTERED.test(text) && !this.registered) {
        this.registered = true
        this.verify(gen)
      }
      const bad = text.split('\n').find((l) => /\bERR\b|error=|failed|refused|unable/i.test(l) && !/no recent network activity/i.test(l))
      if (bad) this.detail = bad.replace(/^\S+\s+/, '').trim().slice(0, 300)
      // Cloudflare's free quick-tunnel service refuses new addresses for a while when too many were requested
      // from this connection (often after several restarts). Not a network block: wait it out.
      if (!named && /status 429|Too Many Requests|rate.?limit/i.test(text)) this.rateLimited = true
      if (named && /Invalid tunnel token|failed to unmarshal|Unauthorized: Invalid tunnel secret/i.test(text)) {
        this.giveUp(gen, 'Cloudflare did not accept the tunnel token. Check it in Permanent address, or remove it to use the free address.')
      }
    }
    p.stdout.on('data', onText)
    p.stderr.on('data', onText)
    p.on('error', (e) => { if (gen === this.gen) this.giveUp(gen, `Could not start cloudflared: ${e.message}`) })
    p.on('exit', (code) => {
      // a process we stopped ourselves (retry / stop) is not a new failure
      if (gen !== this.gen || !this.wanted || this.proc !== p) return
      this.proc = null
      if (this.rateLimited) return this.waitOut(gen)
      this.next(gen, `cloudflared stopped (exit code ${code}).`)
    })
    // no connection to Cloudflare in time: try the next transport
    this.connectTimer = setTimeout(() => {
      if (gen === this.gen && !this.registered) this.next(gen, 'Could not reach Cloudflare from this network.')
    }, this.t.connect)
  }

  /** The owner's fixed ngrok domain: `ngrok http --url=https://<domain> <relay port>`. The authtoken comes from the
   *  owner's ngrok setup (`ngrok config add-authtoken ...`) or from Settings (passed in the environment only). */
  launchNgrok(gen) {
    const { domain, authtoken = '', bin = null } = this.wanted.ngrok
    const exe = bin || findBin('ngrok')
    const url = `https://${String(domain).replace(/^https?:\/\//, '').replace(/\/.*$/, '')}`
    if (!exe) {
      return this.set({ state: 'missing', url, error: 'ngrok is not installed on this computer (Arch: install the ngrok package from the AUR, or download it from ngrok.com).', detail: '' })
    }
    const port = this.wanted.sshPort || this.wanted.port   // through the relay that marks requests as internet traffic
    const args = ['http', `--url=${url}`, `127.0.0.1:${port}`, '--log', 'stdout', '--log-format', 'logfmt']
    this.set({ state: 'starting', url, error: '', protocol: 'ngrok' })
    this.registered = false
    let p
    try {
      p = spawn(exe, args, { windowsHide: true, env: { ...process.env, ...(authtoken ? { NGROK_AUTHTOKEN: authtoken } : {}) } })
    } catch (e) {
      return this.set({ state: 'error', error: `Could not start ngrok: ${e.message}` })
    }
    this.proc = p
    const onText = (buf) => {
      if (gen !== this.gen) return
      const text = buf.toString()
      this.log(text.replace(/authtoken=\S+/gi, 'authtoken=***'))
      if (NGROK_STARTED.test(text) && !this.registered) { this.registered = true; this.verify(gen) }
      const err = text.split('\n').find((l) => /lvl=(eror|crit)|ERR_NGROK_\d+/i.test(l))
      if (err) this.detail = (err.match(/err="?([^"]+)"?/)?.[1] || err).slice(0, 300)
      if (NGROK_LIMIT.test(text)) {
        this.dropNgrok(gen, `ngrok limit reached (${(text.match(/ERR_NGROK_\d+/) || ['free plan'])[0]}).`)
      } else if (/ERR_NGROK_4018|authtoken/i.test(text) && /lvl=(eror|crit)|ERR_NGROK/i.test(text)) {
        this.dropNgrok(gen, 'ngrok needs your authtoken (Settings → Phone from anywhere).')
      } else if (/ERR_NGROK_(320|319|313|324)|is not reserved|not authorized to use|endpoint .* is already online/i.test(text)) {
        this.dropNgrok(gen, `ngrok could not use ${url}: ${this.detail || 'the domain is used by another ngrok account or computer.'}`)
      }
    }
    p.stdout.on('data', onText)
    p.stderr.on('data', onText)
    p.on('error', (e) => { if (gen === this.gen) this.giveUp(gen, `Could not start ngrok: ${e.message}`) })
    p.on('exit', (code) => {
      if (gen !== this.gen || !this.wanted || this.proc !== p) return
      this.proc = null
      this.next(gen, `ngrok stopped (exit code ${code}).`)
    })
    this.connectTimer = setTimeout(() => {
      if (gen === this.gen && !this.registered) this.next(gen, 'Could not reach ngrok from this network.')
    }, this.t.connect)
  }

  /** Fallback transport: ssh -R to localhost.run. Returns false when ssh is not available. */
  launchSsh(gen) {
    const ssh = this.wanted.ssh || findBin('ssh')
    if (!ssh || (path.isAbsolute(ssh) && !fs.existsSync(ssh))) return false
    // the ssh link arrives on this computer itself: send it through the relay that marks it as internet traffic
    const port = this.wanted.sshPort || this.wanted.port
    const args = ['-T', '-o', 'StrictHostKeyChecking=accept-new', '-o', 'BatchMode=yes', '-o', 'ServerAliveInterval=30',
      '-o', 'ServerAliveCountMax=3', '-o', 'ExitOnForwardFailure=yes', '-o', 'ConnectTimeout=20',
      '-R', `80:127.0.0.1:${port}`, 'nokey@localhost.run']
    this.set({ state: 'starting', url: '', error: '', protocol: 'ssh (localhost.run)' })
    this.registered = false
    let p
    try { p = spawn(ssh, args, { windowsHide: true }) } catch { return false }
    this.proc = p
    const onText = (buf) => {
      if (gen !== this.gen) return
      const text = buf.toString()
      this.log(text)
      const m = text.match(SSH_URL)
      if (m && m[0] !== this.url) {
        this.set({ url: m[0] })
        if (!this.registered) { this.registered = true; this.verify(gen) }
      }
    }
    p.stdout.on('data', onText)
    p.stderr.on('data', onText)
    p.on('error', () => { if (gen === this.gen) this.giveUp(gen, 'Could not reach Cloudflare or the ssh fallback from this network.') })
    p.on('exit', (code) => {
      if (gen !== this.gen || !this.wanted || this.proc !== p) return
      this.proc = null
      this.next(gen, `The secure link stopped (exit code ${code}).`)
    })
    this.connectTimer = setTimeout(() => {
      if (gen === this.gen && !this.registered) this.next(gen, 'Could not reach the ssh fallback from this network.')
    }, this.t.connect)
    return true
  }

  /** Connected to Cloudflare: now make sure the public address really reaches SkinFair. */
  async verify(gen) {
    clearTimeout(this.connectTimer)
    if (!this.url) { // named tunnel without a host name: trust the connection
      this.set({ state: 'on', error: '' })
      return
    }
    this.set({ state: 'checking', error: '' })
    const until = Date.now() + this.t.probeWindow
    while (Date.now() < until) {
      if (gen !== this.gen) return
      if (await this.probe(this.url)) {
        if (gen !== this.gen) return
        this.attempt = 0
        this.limited = 0
        this.set({ state: 'on', error: '', detail: '' })
        this.watch(gen)
        return
      }
      await sleep(this.t.probeGap)
    }
    if (gen === this.gen) this.next(gen, 'The address was created, but requests from the internet do not reach this computer.')
  }

  /** While online: re-check every minute; restart after 3 failed checks in a row. */
  watch(gen) {
    let fails = 0
    clearInterval(this.watchTimer)
    this.watchTimer = setInterval(async () => {
      if (gen !== this.gen) return clearInterval(this.watchTimer)
      if (await this.probe(this.url)) { fails = 0; return }
      if (++fails >= 3) { clearInterval(this.watchTimer); this.next(gen, 'The address stopped answering; reconnecting.') }
    }, this.t.watch)
  }

  next(gen, reason) {
    if (gen !== this.gen) return
    this.kill()
    this.attempt++
    if (this.wanted?.ngrok?.domain && !this.ngrokOff) {
      if (this.attempt >= 3) return this.dropNgrok(gen, `${reason} ngrok could not connect.`)
      this.set({ state: 'starting', error: `${reason} Trying again…` })
      this.retryTimer = setTimeout(() => { if (gen === this.gen && this.wanted) this.launch() }, Math.min(30000, (this.t.retry ?? 1500) * this.attempt * 2))
      return
    }
    // after one round of Cloudflare transports, switch to the ssh fallback (quick address only); then alternate
    if (!this.wanted?.token && this.attempt === PROTOCOLS.length && !this.viaSsh && !this.wanted?.noSsh) this.viaSsh = true
    else if (this.viaSsh && this.attempt >= PROTOCOLS.length + 3) this.viaSsh = false
    if (this.attempt >= PROTOCOLS.length * 3) {
      return this.giveUp(gen, `${reason} Your network may block Cloudflare tunnels (port 7844, UDP and TCP) and ssh (port 22).`)
    }
    this.set({ state: 'starting', url: this.wanted?.token ? this.url : '', error: `${reason} Trying again…` })
    this.retryTimer = setTimeout(() => { if (gen === this.gen && this.wanted) this.launch() }, Math.min(15000, (this.t.retry ?? 1500) * this.attempt))
  }

  /** Rate-limited by Cloudflare (HTTP 429): retry later with growing pauses, without counting it as a network
   *  failure and without asking for new addresses quickly (that would only extend the limit). */
  waitOut(gen) {
    if (gen !== this.gen) return
    this.kill()
    this.limited = (this.limited || 0) + 1
    const mins = this.t.rateWaitMin ?? [1, 2, 5, 10, 15][Math.min(this.limited - 1, 4)]
    const at = new Date(Date.now() + mins * 60000)
    this.set({ state: 'starting', url: '', detail: '',
      error: `Cloudflare's free address service is busy: too many new addresses were requested from this connection (HTTP 429). ` +
        `SkinFair tries again by itself at ${at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}. ` +
        'Please do not restart the app meanwhile. For an address that never changes and is never rate-limited, set up a Permanent address (free).' })
    this.retryTimer = setTimeout(() => { if (gen === this.gen && this.wanted) this.launch() }, mins * 60000)
  }

  giveUp(gen, message) {
    if (gen !== this.gen) return
    this.kill()
    this.gen++
    this.set({ state: 'error', error: message })
  }

  kill() {
    clearTimeout(this.connectTimer)
    clearTimeout(this.retryTimer)
    clearInterval(this.watchTimer)
    const p = this.proc
    this.proc = null
    if (p) { try { p.kill() } catch { /* already gone */ } }
  }

  stop() {
    this.gen++
    this.wanted = null
    this.kill()
    if (this.state !== 'off') this.set({ state: 'off', url: '', error: '', detail: '', protocol: '' })
  }
}

module.exports = { Tunnel, findCloudflared, findBin, httpsProbe, QUICK_URL, SSH_URL, PROTOCOLS }
