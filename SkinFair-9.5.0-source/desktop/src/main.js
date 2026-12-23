// SkinFair desktop shell.
// Starts the bundled backend (FastAPI + models, built with PyInstaller) on a free loopback port, shows a splash
// screen while the models load, then opens the app. User data lives in the OS app-data folder:
//   Windows %APPDATA%\SkinFair\data · macOS ~/Library/Application Support/SkinFair/data · Linux ~/.config/SkinFair/data
const { app, BrowserWindow, Menu, Notification, Tray, dialog, ipcMain, nativeImage, nativeTheme, screen, session, shell } = require('electron')
const crypto = require('crypto')
const { spawn, execFile } = require('child_process')
const fs = require('fs')
const http = require('http')
const net = require('net')
const os = require('os')
const path = require('path')

const isDev = !app.isPackaged
// The app was called "SkinFair AI" before 8.0: keep using that data folder (patients, analyses, settings), so
// nothing seems lost after the rename. New installs use it too, so the place never changes.
const LEGACY_NAME = ['SkinFair', 'AI'].join(' ')
app.setPath('userData', path.join(app.getPath('appData'), LEGACY_NAME))
const DATA_DIR = path.join(app.getPath('userData'), 'data')
const LOG_DIR = path.join(app.getPath('userData'), 'logs')
const READY_TIMEOUT_MS = 5 * 60 * 1000 // first start on a slow disk can take a while

let server = null
let serverUrl = null
let serverPort = null
const crashes = []          // times the analysis engine stopped unexpectedly (restarted automatically)
const MAX_CRASHES = 3
let mainWin = null
let splash = null
let splashAt = 0
const INTRO_MS = 3300   // 9.13.1: the opening animation in the start window plays to the end
let quitting = false
let tray = null

// ---------------------------------------------------------------- smooth graphics
// Linux graphics drivers are often on Chromium's blocklist, which makes the whole app draw in software (laggy
// scrolling, a stuttering 3D body). Use the GPU anyway; if the GPU process ever crashes, the next start falls back
// to safe software mode automatically (or start with SKINFAIR_SAFE_GPU=1).
const GPU_FLAG = path.join(app.getPath('userData'), 'gpu-safe-mode')
const safeGpu = process.env.SKINFAIR_SAFE_GPU === '1' || fs.existsSync(GPU_FLAG)
if (safeGpu) {
  app.disableHardwareAcceleration()
} else {
  app.commandLine.appendSwitch('ignore-gpu-blocklist')
  app.commandLine.appendSwitch('enable-gpu-rasterization')
  app.commandLine.appendSwitch('enable-zero-copy')
  app.commandLine.appendSwitch('enable-features', 'CanvasOopRasterization')
  app.on('child-process-gone', (_e, d) => {
    if (d.type === 'GPU' && d.reason !== 'clean-exit' && d.reason !== 'killed') {
      try { fs.mkdirSync(path.dirname(GPU_FLAG), { recursive: true }); fs.writeFileSync(GPU_FLAG, `${new Date().toISOString()} ${d.reason}\n`) } catch { /* ignore */ }
    }
  })
}

// ---------------------------------------------------------------- desktop settings (window state, kiosk, updates)
const SETTINGS_FILE = path.join(app.getPath('userData'), 'desktop-settings.json')
const DEFAULTS = {
  window: { width: 1440, height: 920, x: undefined, y: undefined, maximized: false, fullscreen: false },
  kiosk: { enabled: false, autostart: false, idleLockMinutes: 0, pinHash: null, pinSalt: null },
  closeToTray: true,                     // closing the window keeps the server running (phones stay connected)
  updates: { enabled: true, url: '' },
  lan: { enabled: false, port: 8787 },  // "Let phones on my Wi-Fi connect"
  // "Let my phone connect from anywhere": ngrok with the owner's fixed domain when ngrok is installed (provider
  // 'auto'), else a Cloudflare Tunnel; the token / authtoken are entered in Settings by the owner, never in the code
  remote: { enabled: false, token: '', hostname: '', provider: 'auto', ngrokDomain: 'garland-speller-applaud.ngrok-free.dev', ngrokToken: '' },
  publicApp: false,  // "Go live for phones": phones find this clinic by themselves (no QR code): opt-in, asked once
  liveAsked: false,
  theme: 'system',                       // light | dark | system: window background before the page loads
  localPort: 0,                          // the app's own server port, kept between launches (same address = the
                                         // page keeps its saved choices: theme, colour, style, open tabs)
  uiPrefs: {},                           // copy of those choices, restored if the page's own storage is empty
}
function loadSettings() {
  try {
    const s = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'))
    return { ...DEFAULTS, ...s, window: { ...DEFAULTS.window, ...s.window }, kiosk: { ...DEFAULTS.kiosk, ...s.kiosk }, updates: { ...DEFAULTS.updates, ...s.updates }, lan: { ...DEFAULTS.lan, ...s.lan }, remote: { ...DEFAULTS.remote, ...s.remote } }
  } catch { return structuredClone(DEFAULTS) }
}
let settings = loadSettings()
function saveSettings() {
  try { fs.mkdirSync(path.dirname(SETTINGS_FILE), { recursive: true }); fs.writeFileSync(SETTINGS_FILE, JSON.stringify(settings, null, 2), { mode: 0o600 }) } catch { /* read-only disk */ }
}
// a private "where am I now" channel for the phone app: the free tunnel address changes whenever this app restarts,
// so the new address is announced on ntfy.sh under a long random name that only phones paired by QR code know
// 6.3: phones stay connected when the window is closed (the app keeps running in the tray; quit from the tray menu)
if (!settings.trayDefault63) { settings.closeToTray = true; settings.trayDefault63 = true; saveSettings() }
if (!settings.remote.channel) { settings.remote.channel = `skinfair-${crypto.randomBytes(16).toString('hex')}`; saveSettings() }
// the SkinFair phone app looks here on its first start, so patients just install it, sign up and are connected
const PUBLIC_CHANNEL = 'skinfair-clinic-5b393183c65394518ac45b489ba91016'
function announceAddress(url) {
  if (settings.publicApp) announceTo(PUBLIC_CHANNEL, url)
  announceTo(settings.remote.channel, url)
}
function announceTo(channel, url, attempt = 0) {
  // retried (up to ~10 minutes) so phones always learn the new address, even if the internet was slow to come up
  const again = () => { if (attempt < 8) setTimeout(() => announceTo(channel, url, attempt + 1), Math.min(120000, 5000 * 2 ** attempt)) }
  try {
    const req = require('https').request(`https://ntfy.sh/${channel}`, { method: 'POST', timeout: 10000,
      headers: { 'Content-Type': 'text/plain', 'Cache': 'yes', 'User-Agent': 'SkinFair-desktop' } }, (res) => { res.resume(); if (res.statusCode >= 400) again() })
    req.on('error', again)
    req.on('timeout', () => req.destroy())
    req.end(url)
  } catch { again() }
}
const hashPin = (pin, salt) => crypto.scryptSync(String(pin), salt, 32).toString('hex')
const checkPin = (pin) => {
  const k = settings.kiosk
  if (!k.pinHash) return true
  try { return crypto.timingSafeEqual(Buffer.from(hashPin(pin, k.pinSalt), 'hex'), Buffer.from(k.pinHash, 'hex')) } catch { return false }
}
// public view of the settings for the web UI (never the PIN hash)
const publicSettings = () => ({
  kiosk: { enabled: settings.kiosk.enabled, autostart: settings.kiosk.autostart, idleLockMinutes: settings.kiosk.idleLockMinutes, hasPin: !!settings.kiosk.pinHash },
  closeToTray: settings.closeToTray, updates: settings.updates, fullscreen: !!mainWin?.isFullScreen(), version: app.getVersion(),
  platform: process.platform, autostartSupported: true,
  lan: { enabled: settings.lan.enabled, port: serverPort, addresses: settings.lan.enabled ? lanAddresses() : [] },
  // the token is a secret: the web UI only learns whether one is saved
  remote: { enabled: settings.remote.enabled, hostname: settings.remote.hostname, hasToken: !!settings.remote.token, channel: settings.remote.channel,
    installed: !!findCloudflared(), provider: settings.remote.provider, ngrokDomain: settings.remote.ngrokDomain,
    hasNgrokToken: !!settings.remote.ngrokToken, ngrokInstalled: !!require('./tunnel').findBin('ngrok'), ...tunnel.status() },
  publicApp: !!settings.publicApp,
})

const { Tunnel, findCloudflared } = require('./tunnel')
const tunnel = new Tunnel({ log: (t) => { try { fs.appendFileSync(path.join(LOG_DIR, 'tunnel.log'), t) } catch { /* ignore */ } } })
let announced = ''
tunnel.on('status', () => {
  const st = tunnel.status()
  if (st.state === 'on' && st.url && st.url !== announced) { announced = st.url; announceAddress(st.url) }
  mainWin?.webContents.send('remote-status', publicSettings().remote)
})
// "Go live for phones" with "phones on my Wi-Fi": tell the app this computer's Wi-Fi address(es) as well, so a phone on
// the same Wi-Fi connects directly (no internet link needed, works even where the mobile network blocks trycloudflare)
function announceWifi() {
  if (!settings.lan.enabled || !(settings.publicApp || settings.remote.enabled)) return
  for (const ip of lanAddresses()) announceAddress(`http://${ip}:${serverPort}`)
}
// the laptop moved to another network (another Wi-Fi, a phone's hotspot, or it started its own hotspot): tell the
// phones its new address straight away, so they reconnect by themselves
let lastNets = ''
function watchNetworks() {
  setInterval(() => {
    const now = lanAddresses().sort().join(',')
    if (now !== lastNets) { lastNets = now; if (now) announceWifi() }
  }, 15000).unref?.()
}
let remoteProxy = null
async function startTunnel() {
  if (!settings.remote.enabled || !serverPort) return
  // relay for the ssh backup link (used only if Cloudflare cannot be reached from this network)
  if (!remoteProxy) {
    try { remoteProxy = await require('./remote-proxy').startRemoteProxy(serverPort) } catch { remoteProxy = null }
  }
  if (!settings.remote.enabled) return
  const r = settings.remote
  const ngrok = r.ngrokDomain && (r.provider === 'ngrok' || (r.provider === 'auto' && require('./tunnel').findBin('ngrok')))
    ? { domain: r.ngrokDomain, authtoken: r.ngrokToken } : null
  tunnel.start({ port: serverPort, token: r.token, hostname: r.hostname, ngrok, sshPort: remoteProxy?.port, noSsh: !remoteProxy })
}

// IPv4 addresses on private networks (home / clinic Wi-Fi), for the phone app's QR code
function lanAddresses() {
  const out = []
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) {
      if (a.family === 'IPv4' && !a.internal && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a.address)) out.push(a.address)
    }
  }
  return out
}

function setAutostart(on) {
  if (process.platform === 'linux') {
    // AppImage / deb: an XDG autostart entry
    const dir = path.join(app.getPath('home'), '.config', 'autostart')
    const file = path.join(dir, 'skinfair-ai.desktop')
    const exe = process.env.APPIMAGE || process.execPath
    try {
      if (on) {
        fs.mkdirSync(dir, { recursive: true })
        fs.writeFileSync(file, `[Desktop Entry]\nType=Application\nName=SkinFair\nExec="${exe}"\nX-GNOME-Autostart-enabled=true\n`)
      } else fs.rmSync(file, { force: true })
    } catch { /* ignore */ }
  } else {
    app.setLoginItemSettings({ openAtLogin: on })
  }
}

function setFullScreen(on) {
  if (!mainWin) return
  mainWin.setFullScreen(on)
}

// One copy at a time. Clicking the icon again brings the running copy to the front, even when its window is hidden
// (closed to the tray) or still starting. If the running copy is an OLDER version (e.g. left in the tray before an
// update), it closes itself and this newer copy starts instead.
const LOCK = { version: app.getVersion() }
const newer = (a = '0', b = '0') => {
  const pa = String(a).split('.').map(Number); const pb = String(b).split('.').map(Number)
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0)
  return false
}
const lockReady = app.requestSingleInstanceLock(LOCK) ? Promise.resolve(true) : new Promise((resolve) => {
  let tries = 0
  const t = setInterval(() => {   // give an older copy time to close, then take over; otherwise just exit
    if (app.requestSingleInstanceLock(LOCK)) { clearInterval(t); resolve(true) } else if (++tries >= 4) { clearInterval(t); resolve(false) }
  }, 2000)
})
app.on('second-instance', (_e, _argv, _cwd, other) => {
  if (other?.version && newer(other.version, app.getVersion())) {   // a newer version was opened: make way for it
    quitting = true
    app.quit()
    return
  }
  if (mainWin) {
    if (mainWin.isMinimized()) mainWin.restore()
    mainWin.show()
    mainWin.focus()
  } else if (splash && !splash.isDestroyed()) {
    splash.show()
    splash.focus()
  }
})

// asked once: should phones find this clinic by themselves (internet link + the app's built-in directory)?
async function askGoLive() {
  if (settings.liveAsked || settings.kiosk.enabled || !mainWin) return
  const { response } = await dialog.showMessageBox(mainWin, {
    type: 'question', buttons: ['Go live for phones', 'Not now'], defaultId: 0, cancelId: 1, noLink: true,
    title: 'Let patients connect without a QR code?',
    message: 'Make SkinFair reachable for phones over the internet?',
    detail: 'Patients and staff then just install the app, create an account or sign in with Google, and are connected: no QR code or address. '
      + 'This computer opens a secure internet link (Cloudflare) while SkinFair runs, and announces it to the app. Everyone still needs an account. '
      + 'You can switch this off any time in Settings → Phone.',
  })
  settings.liveAsked = true
  if (response === 0) {
    settings.publicApp = true
    if (!settings.remote.enabled || !settings.lan.enabled) {
      settings.remote.enabled = true; settings.lan.enabled = true
      saveSettings(); quitting = true; app.relaunch(); app.exit(0); return
    }
    const st = tunnel.status()
    if (st.state === 'on' && st.url) announceAddress(st.url)
  }
  saveSettings()
}

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer()
    srv.unref()
    srv.on('error', reject)
    srv.listen(0, '127.0.0.1', () => { const { port } = srv.address(); srv.close(() => resolve(port)) })
  })
}

function portFree(port) {
  return new Promise((resolve) => {
    const srv = net.createServer()
    srv.once('error', () => resolve(false))
    srv.listen(port, '0.0.0.0', () => srv.close(() => resolve(true)))
  })
}

function serverCommand() {
  if (!isDev) {
    // Windows build: the embeddable Python with the app as plain files (desktop/scripts/build_win_server.py)
    const winPy = path.join(process.resourcesPath, 'server', 'python', 'python.exe')
    if (process.platform === 'win32' && fs.existsSync(winPy)) {
      const backend = path.join(process.resourcesPath, 'server', 'app', 'backend')
      return { cmd: winPy, args: ['-u', path.join(backend, 'desktop_server.py')], cwd: backend }
    }
    const exe = process.platform === 'win32' ? 'skinfair-server.exe' : 'skinfair-server'
    return { cmd: path.join(process.resourcesPath, 'server', exe), args: [], cwd: path.join(process.resourcesPath, 'server') }
  }
  // development: run the backend from the repository with the local Python
  const python = process.env.SKINFAIR_PYTHON || (process.platform === 'win32' ? 'python' : 'python3')
  const backend = path.resolve(__dirname, '..', '..', 'backend')
  return { cmd: python, args: [path.join(backend, 'desktop_server.py')], cwd: backend }
}

function startServer(port) {
  fs.mkdirSync(DATA_DIR, { recursive: true })
  fs.mkdirSync(LOG_DIR, { recursive: true })
  const log = fs.createWriteStream(path.join(LOG_DIR, 'server.log'), { flags: 'a' })
  log.write(`\n--- ${new Date().toISOString()} starting on port ${port}\n`)
  const { cmd, args, cwd } = serverCommand()
  server = spawn(cmd, args, {
    cwd,
    env: { ...process.env, PORT: String(port), DATA_DIR, PYTHONUNBUFFERED: '1', ...(settings.lan.enabled ? { SKINFAIR_LAN: '1' } : {}),
      ...(settings.remote.enabled ? { SKINFAIR_REMOTE: '1', REMOTE_HOSTNAMES: JSON.stringify([settings.remote.hostname, settings.remote.ngrokDomain].filter(Boolean).map((h) => h.replace(/^https?:\/\//, '').replace(/\/.*$/, ''))) } : {}),
      // the Android app offered to phones that scan the QR code (bundled with the desktop app)
      ...(app.isPackaged && fs.existsSync(path.join(process.resourcesPath, 'android', 'SkinFair-AI.apk')) ? { APK_PATH: path.join(process.resourcesPath, 'android', 'SkinFair-AI.apk') } : {}) },
    windowsHide: true,
  })
  server.stdout.pipe(log)
  server.stderr.pipe(log)
  server.on('exit', (code) => {
    log.write(`--- server exited with code ${code}\n`)
    server = null
    if (quitting) return
    // 9.10: a crash (e.g. at the first start after an update, while the AI models load) restarts the engine by itself,
    // up to 3 times in 3 minutes, instead of asking the user to restart the whole app
    const now = Date.now()
    crashes.push(now)
    while (crashes.length && now - crashes[0] > 180000) crashes.shift()
    if (crashes.length <= MAX_CRASHES) {
      log.write(`--- restarting the analysis engine (${crashes.length}/${MAX_CRASHES})\n`)
      setTimeout(() => {
        if (quitting) return
        startServer(port)
        waitReady(serverUrl, Date.now() + READY_TIMEOUT_MS).then(() => mainWin?.webContents.reload()).catch(() => {})
      }, 1500)
      return
    }
    {
      dialog.showMessageBox({ type: 'error', title: 'SkinFair', message: 'The analysis engine stopped unexpectedly.',
        detail: `Exit code ${code}. You can restart the app; details are in the log file.`, buttons: ['Open logs', 'Quit'] })
        .then(({ response }) => { if (response === 0) shell.openPath(LOG_DIR); app.quit() })
    }
  })
}

function waitReady(url, deadline) {
  return new Promise((resolve, reject) => {
    const tick = () => {
      if (Date.now() > deadline) return reject(new Error('The analysis engine did not start in time.'))
      if (!server && crashes.length > MAX_CRASHES) return reject(new Error('The analysis engine exited during start-up.'))
      if (!server) return setTimeout(tick, 700)   // restarting after a crash
      // liveness, not readiness: the window opens while the AI models finish loading in the background
      http.get(`${url}/api/health`, (res) => {
        res.resume()
        if (res.statusCode === 200) resolve()
        else setTimeout(tick, 700)
      }).on('error', () => setTimeout(tick, 700))
    }
    tick()
  })
}

function stopServer() {
  if (!server) return
  const pid = server.pid
  if (process.platform === 'win32') execFile('taskkill', ['/pid', String(pid), '/T', '/F'], () => {})
  else { try { server.kill('SIGTERM') } catch { /* already gone */ } setTimeout(() => { try { process.kill(pid, 'SIGKILL') } catch { /* gone */ } }, 4000) }
}

const isDark = () => settings.theme === 'dark' || (settings.theme !== 'light' && nativeTheme.shouldUseDarkColors)
const BG = () => (isDark() ? '#0A0A0B' : '#EDEDED')

function createSplash() {
  splashAt = Date.now()
  splash = new BrowserWindow({ width: 560, height: 620, frame: false, resizable: false, show: false, transparent: false,
    backgroundColor: '#0B1122', icon: path.join(__dirname, '..', 'build', 'icon.png'), webPreferences: { sandbox: true } })
  splash.loadFile(path.join(__dirname, 'splash.html'), { query: { theme: isDark() ? 'dark' : 'light' } })
  splash.once('ready-to-show', () => splash.show())
}

function isAppUrl(u) {
  try { return new URL(u).origin === new URL(serverUrl).origin } catch { return false }
}

function createMain() {
  const w = settings.window
  // ignore a saved position that is no longer on any screen (monitor unplugged)
  const onScreen = w.x !== undefined && screen.getAllDisplays().some((d) => {
    const b = d.workArea
    return w.x >= b.x - 50 && w.y >= b.y - 50 && w.x < b.x + b.width && w.y < b.y + b.height
  })
  const kiosk = settings.kiosk.enabled
  mainWin = new BrowserWindow({
    width: w.width, height: w.height, ...(onScreen ? { x: w.x, y: w.y } : {}), minWidth: 380, minHeight: 600, show: false,
    backgroundColor: BG(), kiosk, fullscreen: kiosk || w.fullscreen,
    title: 'SkinFair', icon: path.join(__dirname, '..', 'build', 'icon.png'), autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: true, backgroundThrottling: true, autoplayPolicy: 'no-user-gesture-required' },
  })
  mainWin.webContents.setUserAgent(`${mainWin.webContents.getUserAgent()} SkinFairDesktop/${app.getVersion()}`)
  // external links (maps, phone numbers, Google sign-in) open in the system browser
  mainWin.webContents.setWindowOpenHandler(({ url }) => {
    if (isAppUrl(url)) return { action: 'allow' }
    if (/^(https?|mailto|tel):/.test(url)) shell.openExternal(url)
    return { action: 'deny' }
  })
  mainWin.webContents.on('will-navigate', (e, url) => {
    if (!isAppUrl(url)) { e.preventDefault(); if (/^https?:/.test(url)) shell.openExternal(url) }
  })
  mainWin.loadURL(serverUrl)
  mainWin.once('ready-to-show', () => {
    const wait = splash ? Math.max(0, splashAt + INTRO_MS - Date.now()) : 0
    setTimeout(() => {
      splash?.destroy(); splash = null
      if (settings.window.maximized && !kiosk) mainWin.maximize()
      mainWin.show()
    }, wait)
  })
  // remember size, position, maximised and full-screen state
  const remember = () => {
    if (!mainWin || mainWin.isMinimized()) return
    const fs_ = mainWin.isFullScreen()
    const max = mainWin.isMaximized()
    settings.window = { ...settings.window, maximized: max, fullscreen: settings.kiosk.enabled ? settings.window.fullscreen : fs_ }
    if (!max && !fs_) Object.assign(settings.window, mainWin.getBounds())
  }
  let t = null
  const later = () => { clearTimeout(t); t = setTimeout(() => { remember(); saveSettings() }, 400) }
  for (const ev of ['resize', 'move', 'maximize', 'unmaximize']) mainWin.on(ev, later)
  for (const ev of ['enter-full-screen', 'leave-full-screen']) {
    mainWin.on(ev, () => { later(); mainWin.webContents.send('fullscreen-changed', mainWin.isFullScreen()) })
  }
  // F11 works even with the menu hidden (kiosk mode keeps the window full screen)
  mainWin.webContents.on('before-input-event', (e, input) => {
    if (input.type === 'keyDown' && input.key === 'F11' && !settings.kiosk.enabled) { e.preventDefault(); setFullScreen(!mainWin.isFullScreen()) }
  })
  mainWin.on('close', (e) => {
    remember(); saveSettings()
    if (settings.kiosk.enabled && !quitting) { e.preventDefault(); return } // leave kiosk mode with the PIN first
    if (settings.closeToTray && tray && !quitting) {
      e.preventDefault(); mainWin.hide()
      if (!settings.trayHintShown) {
        settings.trayHintShown = true; saveSettings()
        try { new Notification({ title: 'SkinFair is still running', body: 'Phones stay connected. Open it again from the tray icon, or choose Quit there to stop it.' }).show() } catch { /* no notifications */ }
      }
    }
  })
  mainWin.on('closed', () => { mainWin = null })
}

function permissions() {
  // camera (live analysis) and geolocation (find care) are allowed for the app's own pages only
  const allowed = new Set(['media', 'geolocation', 'clipboard-sanitized-write', 'fullscreen'])
  session.defaultSession.setPermissionRequestHandler((wc, perm, cb, details) => cb(allowed.has(perm) && isAppUrl(details.requestingUrl || wc.getURL())))
  session.defaultSession.setPermissionCheckHandler((wc, perm, origin) => allowed.has(perm) && isAppUrl(origin))
}

function menu() {
  if (settings.kiosk.enabled) { Menu.setApplicationMenu(null); return }
  const tpl = [
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' }] : []),
    { label: 'File', submenu: [{ label: 'Open data folder', click: () => shell.openPath(DATA_DIR) }, { label: 'Open logs', click: () => shell.openPath(LOG_DIR) }, { type: 'separator' }, { role: 'quit' }] },
    { role: 'editMenu' },
    { label: 'View', submenu: [{ role: 'reload' }, { role: 'forceReload' }, ...(isDev ? [{ role: 'toggleDevTools' }] : []), { type: 'separator' }, { label: 'Actual size', accelerator: 'CmdOrCtrl+0', click: () => mainWin?.webContents.send('zoom-step', 0) },
      { label: 'Zoom in', accelerator: 'CmdOrCtrl+=', click: () => mainWin?.webContents.send('zoom-step', 1) },
      { label: 'Zoom out', accelerator: 'CmdOrCtrl+-', click: () => mainWin?.webContents.send('zoom-step', -1) }, { type: 'separator' }, { label: 'Full screen', accelerator: 'F11', click: () => setFullScreen(!mainWin?.isFullScreen()) }] },
    { label: 'Help', submenu: [{ label: 'Install update…', click: () => installFromFile() }, { label: 'Check for updates', click: () => checkUpdates(true) }, { label: `About SkinFair ${app.getVersion()}`, click: () => mainWin?.loadURL(`${serverUrl}/settings?tab=about`) }] },
    { role: 'windowMenu' },
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(tpl))
}

function showWindow() {
  if (!mainWin) return
  if (mainWin.isMinimized()) mainWin.restore()
  mainWin.show(); mainWin.focus()
}

function createTray() {
  try {
    const icon = nativeImage.createFromPath(path.join(__dirname, '..', 'build', 'icon.png')).resize({ width: 22, height: 22 })
    tray = new Tray(icon)
    tray.setToolTip('SkinFair')
    const build = () => Menu.buildFromTemplate([
      { label: 'Open SkinFair', click: showWindow },
      { label: 'New analysis', click: () => { showWindow(); mainWin?.loadURL(`${serverUrl}/predict`) } },
      { type: 'separator' },
      { label: 'Full screen', type: 'checkbox', checked: !!mainWin?.isFullScreen(), enabled: !settings.kiosk.enabled, click: () => { showWindow(); setFullScreen(!mainWin?.isFullScreen()) } },
      { label: 'Install update…', click: () => { showWindow(); installFromFile() } },
      { type: 'separator' },
      { label: 'Quit', enabled: !settings.kiosk.enabled, click: () => { quitting = true; app.quit() } },
    ])
    tray.setContextMenu(build())
    tray.on('click', showWindow)
    setInterval(() => tray && tray.setContextMenu(build()), 5000)
  } catch { tray = null } // some Linux desktops have no tray
}

// ---------------------------------------------------------------- updates (electron-updater)
let updater = null
let updateState = { status: 'idle', message: '' }
function sendUpdate(state) {
  updateState = state
  mainWin?.webContents.send('update-status', state)
}
function checkUpdates(manual = false) {
  if (isDev) return sendUpdate({ status: 'unavailable', message: 'Updates are checked in the installed app only.' })
  if (!settings.updates.enabled && !manual) return
  if (!settings.updates.url) {
    return manual ? installFromFile() : undefined   // no update server set: install the downloaded files instead
  }
  if (process.platform === 'linux' && !process.env.APPIMAGE) {
    return sendUpdate({ status: 'unavailable', message: 'Automatic updates work in the AppImage version. Install the new .deb from the releases page.' })
  }
  try {
    if (!updater) {
      updater = require('electron-updater').autoUpdater
      updater.autoDownload = true
      updater.on('checking-for-update', () => sendUpdate({ status: 'checking', message: 'Checking for updates…' }))
      updater.on('update-available', (i) => sendUpdate({ status: 'downloading', message: `Downloading version ${i.version}…` }))
      updater.on('update-not-available', () => sendUpdate({ status: 'current', message: `You have the latest version (${app.getVersion()}).` }))
      updater.on('download-progress', (p) => sendUpdate({ status: 'downloading', message: `Downloading… ${Math.round(p.percent)}%` }))
      updater.on('update-downloaded', (i) => {
        sendUpdate({ status: 'ready', message: `Version ${i.version} is ready. Restart to install.` })
        notify('Update ready', `SkinFair ${i.version} will be installed when you restart the app.`)
      })
      updater.on('error', (e) => sendUpdate({ status: 'error', message: `Update failed: ${e.message.split('\n')[0]}` }))
    }
    // only an update server the owner entered (Settings → Desktop) is ever contacted; there is no default one
    updater.setFeedURL({ provider: 'generic', url: settings.updates.url })
    updater.checkForUpdates().catch(() => {})
  } catch (e) { sendUpdate({ status: 'error', message: e.message }) }
}

// One-click update from the downloaded files (Help → Install update…): see update-file.js
async function installFromFile() {
  const uf = require('./update-file')
  const current = process.platform === 'linux' ? process.env.APPIMAGE : process.execPath
  if (process.platform === 'linux' && !current) {
    return dialog.showMessageBox(mainWin, { type: 'info', message: 'Install update', detail: 'Updates from a file work in the AppImage version of SkinFair.' })
  }
  const { canceled, filePaths } = await dialog.showOpenDialog(mainWin, {
    title: 'Choose the new SkinFair (the AppImage, any of its parts, or the Windows installer)',
    defaultPath: app.getPath('downloads'), properties: ['openFile'],
  })
  if (canceled || !filePaths?.[0]) return
  try {
    sendUpdate({ status: 'checking', message: 'Checking the update…' })
    const { name, files, dir } = uf.collect(filePaths[0])
    const version = uf.versionOf(name)
    if (!/^SkinFair([- ]AI)?[- ]/i.test(name) || !version) throw new Error(`${name} is not a SkinFair update.`)
    if (!uf.newer(version, uf.versionOf(app.getVersion()))) {
      const { response } = await dialog.showMessageBox(mainWin, { type: 'question', buttons: ['Install anyway', 'Cancel'], defaultId: 1, cancelId: 1,
        message: `Version ${version.join('.')} is not newer than this one (${app.getVersion()}).` })
      if (response !== 0) { sendUpdate({ status: 'idle', message: '' }); return }
    }
    const sums = await uf.verify(files, dir)
    if (process.platform === 'win32') {
      // the installer, or its parts (joined into a temporary installer first)
      let setup = files[0]
      if (files.length > 1) {
        setup = path.join(app.getPath('temp'), name.endsWith('.exe') ? name : `${name}.exe`)
        sendUpdate({ status: 'downloading', message: `Joining ${files.length} parts…` })
        await uf.join(files, setup)
      }
      if (!uf.isExe(setup)) throw new Error('Choose the SkinFair Setup .exe file (or any one of its parts).')
      const { spawn } = require('child_process')
      spawn(setup, [], { detached: true, stdio: 'ignore' }).unref()
      quitting = true
      return app.quit()
    }
    const dest = path.join(path.dirname(current), name.endsWith('.AppImage') ? name : `${name}.AppImage`)
    if (path.resolve(dest) === path.resolve(current)) throw new Error('This version is the one running now.')
    sendUpdate({ status: 'downloading', message: files.length > 1 ? `Joining ${files.length} parts…` : 'Copying…' })
    await uf.join(files, dest)
    if (!uf.isAppImage(dest)) { fs.rmSync(dest, { force: true }); throw new Error('The joined file is not an AppImage. A part may be missing or damaged; download the parts again.') }
    fs.chmodSync(dest, 0o755)
    const home = app.getPath('home')
    const changed = uf.repoint(current, dest, [path.join(home, '.local', 'share', 'applications'), path.join(home, '.config', 'autostart')])
    sendUpdate({ status: 'ready', message: `Version ${version.join('.')} is installed.` })
    const { response, checkboxChecked } = await dialog.showMessageBox(mainWin, {
      type: 'info', buttons: ['Restart now', 'Later'], defaultId: 0, cancelId: 1,
      message: `SkinFair ${version.join('.')} is installed.`,
      detail: `${sums === 'checked' ? 'Every file matched SHA256SUMS. ' : ''}${changed.length ? 'The menu entry now opens the new version. ' : ''}Restart to use it.`,
      checkboxLabel: `Remove the old version (${path.basename(current)})`, checkboxChecked: true,
    })
    if (response !== 0) return
    const { spawn } = require('child_process')
    // start the new version once this one has closed (its server and Wi-Fi port are free again)
    spawn('/bin/sh', ['-c', 'sleep 3; if [ "$3" = 1 ]; then rm -f -- "$1"; fi; exec "$2"', 'sh', current, dest, checkboxChecked ? '1' : '0'],
      { detached: true, stdio: 'ignore' }).unref()
    quitting = true
    app.quit()
  } catch (e) {
    sendUpdate({ status: 'error', message: e.message })
    dialog.showMessageBox(mainWin, { type: 'error', message: 'The update was not installed.', detail: e.message })
  }
}

function notify(title, body) {
  if (!Notification.isSupported()) return false
  const n = new Notification({ title, body, icon: path.join(__dirname, '..', 'build', 'icon.png') })
  n.on('click', showWindow)
  n.show()
  return true
}

function ipc() {
  ipcMain.handle('open-logs', () => shell.openPath(LOG_DIR))
  // zoom chosen in Settings → Appearance (or Ctrl + / Ctrl − / Ctrl 0): the whole window scales
  ipcMain.handle('zoom:set', (e, f) => { const z = Math.min(1.5, Math.max(0.8, Number(f) || 1)); e.sender.setZoomFactor(z); return z })
  ipcMain.handle('settings:get', () => publicSettings())
  ipcMain.handle('remote:retry', () => { if (settings.remote.enabled) { if (tunnel.wanted) tunnel.retry(); else startTunnel() } return publicSettings().remote })
  // the page's look (theme, colour, style, open tabs): kept here too, so it survives a change of address
  ipcMain.on('prefs:get', (e) => { e.returnValue = { ...(settings.theme && settings.theme !== 'system' ? { skinfair_theme: settings.theme } : {}), ...(settings.uiPrefs || {}) } })
  ipcMain.handle('prefs:set', (_e, patch) => {
    if (!patch || typeof patch !== 'object') return
    const clean = {}
    for (const [k, v] of Object.entries(patch)) if (/^skinfair[._][\w.]{1,40}$/.test(k) && (v === null || (typeof v === 'string' && v.length < 200))) clean[k] = v
    settings.uiPrefs = { ...(settings.uiPrefs || {}), ...clean }
    for (const k of Object.keys(settings.uiPrefs)) if (settings.uiPrefs[k] === null) delete settings.uiPrefs[k]
    saveSettings()
  })
  ipcMain.handle('theme:set', (_e, mode) => {
    if (['light', 'dark', 'system'].includes(mode) && settings.theme !== mode) {
      settings.theme = mode
      nativeTheme.themeSource = mode
      mainWin?.setBackgroundColor(BG())
      saveSettings()
    }
  })
  ipcMain.handle('fullscreen:toggle', () => { if (!settings.kiosk.enabled) setFullScreen(!mainWin?.isFullScreen()); return !!mainWin?.isFullScreen() })
  ipcMain.handle('notify', (_e, title, body) => notify(String(title).slice(0, 120), String(body || '').slice(0, 400)))
  ipcMain.handle('updates:check', () => { checkUpdates(true); return updateState })
  ipcMain.handle('updates:file', () => { installFromFile(); return true })
  ipcMain.handle('updates:install', () => { if (updater && updateState.status === 'ready') { quitting = true; updater.quitAndInstall() } })
  ipcMain.handle('pin:verify', (_e, pin) => checkPin(pin))
  ipcMain.handle('settings:set', (_e, patch) => {
    // changing kiosk/lock settings needs the current PIN once one is set
    if (settings.kiosk.pinHash && !checkPin(patch?.currentPin)) return { ok: false, error: 'The PIN is not correct.' }
    if (patch.newPin !== undefined) {
      if (patch.newPin && !/^\d{4,8}$/.test(patch.newPin)) return { ok: false, error: 'Use a PIN of 4 to 8 digits.' }
      if (patch.newPin) { settings.kiosk.pinSalt = crypto.randomBytes(16).toString('hex'); settings.kiosk.pinHash = hashPin(patch.newPin, settings.kiosk.pinSalt) }
      else { settings.kiosk.pinHash = null; settings.kiosk.pinSalt = null }
    }
    const k = patch.kiosk || {}
    if (k.enabled && !settings.kiosk.pinHash) return { ok: false, error: 'Set a PIN first: it is needed to leave kiosk mode.' }
    const lanChange = patch.lan && patch.lan.enabled !== undefined && !!patch.lan.enabled !== settings.lan.enabled
    if (lanChange) settings.lan.enabled = !!patch.lan.enabled
    let remoteChange = false
    let lanTurnedOn = false
    if (patch.remote) {
      const r = patch.remote
      if (r.token !== undefined) { const t = String(r.token || '').trim(); if (t && !/^[A-Za-z0-9+/=_-]{40,4000}$/.test(t)) return { ok: false, error: 'That does not look like a Cloudflare tunnel token.' }; settings.remote.token = t; remoteChange = settings.remote.enabled }
      if (r.hostname !== undefined) { settings.remote.hostname = String(r.hostname || '').trim().replace(/^https?:\/\//, '').replace(/\/.*$/, ''); remoteChange = remoteChange || settings.remote.enabled }
      if (r.enabled !== undefined && !!r.enabled !== settings.remote.enabled) { settings.remote.enabled = !!r.enabled; remoteChange = true }
      if (r.provider !== undefined && ['auto', 'ngrok', 'cloudflare'].includes(r.provider)) { settings.remote.provider = r.provider; remoteChange = remoteChange || settings.remote.enabled }
      if (r.ngrokDomain !== undefined) {
        const d = String(r.ngrokDomain || '').trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '').toLowerCase()
        if (d && !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d)) return { ok: false, error: 'That does not look like an ngrok domain (e.g. my-name.ngrok-free.dev).' }
        settings.remote.ngrokDomain = d; remoteChange = remoteChange || settings.remote.enabled
      }
      if (r.ngrokToken !== undefined) {
        const t = String(r.ngrokToken || '').trim()
        if (t && !/^[A-Za-z0-9_-]{20,200}$/.test(t)) return { ok: false, error: 'That does not look like an ngrok authtoken.' }
        settings.remote.ngrokToken = t; remoteChange = remoteChange || settings.remote.enabled
      }
    }
    if (patch.publicApp !== undefined) {
      settings.publicApp = !!patch.publicApp; settings.liveAsked = true
      if (settings.publicApp && !settings.lan.enabled) { settings.lan.enabled = true; lanTurnedOn = true }
      if (settings.publicApp && tunnel.status().state === 'on' && tunnel.status().url) announceAddress(tunnel.status().url)
    }
    const relaunch = lanChange || lanTurnedOn || remoteChange || (k.enabled !== undefined && k.enabled !== settings.kiosk.enabled)
    if (k.enabled !== undefined) settings.kiosk.enabled = !!k.enabled
    if (k.autostart !== undefined) { settings.kiosk.autostart = !!k.autostart; setAutostart(settings.kiosk.autostart) }
    if (k.idleLockMinutes !== undefined) settings.kiosk.idleLockMinutes = Math.max(0, Math.min(240, Number(k.idleLockMinutes) || 0))
    if (patch.closeToTray !== undefined) settings.closeToTray = !!patch.closeToTray
    if (patch.updates) settings.updates = { ...settings.updates, enabled: !!patch.updates.enabled, url: String(patch.updates.url || '').trim() }
    saveSettings()
    if (relaunch) setTimeout(() => { quitting = true; app.relaunch(); app.exit(0) }, 600)
    return { ok: true, relaunch, settings: publicSettings() }
  })
}

/** 9.12: once per version, put the new icon into the Linux menu entry (see update-file.js refreshMenuIcons). */
function refreshLinuxMenuIcon() {
  if (process.platform !== 'linux' || !app.isPackaged) return
  const mark = path.join(app.getPath('userData'), `menu-icon-${app.getVersion()}`)
  if (fs.existsSync(mark)) return
  try {
    const uf = require('./update-file')
    const home = app.getPath('home')
    const base = nativeImage.createFromPath(path.join(__dirname, '..', 'build', 'icon.png'))
    const icons = path.join(home, '.local', 'share', 'icons')
    const done = uf.refreshMenuIcons(path.join(home, '.local', 'share', 'applications'), icons,
      (n) => base.resize({ width: n, height: n, quality: 'best' }).toPNG())
    if (done.length) {
      const { spawn } = require('child_process')
      for (const [cmd, args] of [['gtk-update-icon-cache', ['-f', '-t', path.join(icons, 'hicolor')]], ['update-desktop-database', [path.join(home, '.local', 'share', 'applications')]], ['xdg-desktop-menu', ['forceupdate']]]) {
        try { spawn(cmd, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref() } catch { /* not installed */ }
      }
      try { const t = new Date(); fs.utimesSync(path.join(icons, 'hicolor'), t, t) } catch { /* ignore */ }
    }
    fs.writeFileSync(mark, `${done.length} icon files\n`)
  } catch { /* never block start-up */ }
}

app.whenReady().then(async () => {
  if (!(await lockReady)) { app.quit(); return }
  ipc()
  menu()
  createSplash()
  setTimeout(refreshLinuxMenuIcon, 4000)
  try {
    // phones remember the address, so "phones on my Wi-Fi" uses a fixed port when it is free
    // otherwise the same port as last time, so the page keeps its saved choices (light/dark mode etc.)
    let port
    if (settings.lan.enabled && await portFree(settings.lan.port)) port = settings.lan.port
    else if (settings.localPort && await portFree(settings.localPort)) port = settings.localPort
    else port = await freePort()
    if (!settings.lan.enabled && settings.localPort !== port) { settings.localPort = port; saveSettings() }
    serverPort = port
    serverUrl = `http://127.0.0.1:${port}`
    startServer(port)
    permissions()
    await waitReady(serverUrl, Date.now() + READY_TIMEOUT_MS)
    createMain()
    setTimeout(askGoLive, 8000)
    setTimeout(() => { lastNets = lanAddresses().sort().join(','); announceWifi(); watchNetworks() }, 3000)
    createTray()
    startTunnel()
    setTimeout(() => checkUpdates(false), 15000)
  } catch (err) {
    splash?.destroy()
    const { response } = await dialog.showMessageBox({ type: 'error', title: 'SkinFair', message: 'SkinFair could not start.',
      detail: `${err.message}\nThe log file has details.`, buttons: ['Open logs', 'Quit'] })
    if (response === 0) await shell.openPath(LOG_DIR)
    app.quit()
  }
})

app.on('activate', () => { if (!mainWin && serverUrl && server) createMain() })
app.on('window-all-closed', () => { if (process.platform !== 'darwin' && !(settings.closeToTray && tray)) app.quit() })
app.on('before-quit', () => { quitting = true; tunnel.stop(); stopServer() })
app.on('will-quit', stopServer)
