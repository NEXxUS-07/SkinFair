// Bridge between the web UI and the desktop shell: full screen, kiosk / idle-lock settings, notifications, updates.
const { contextBridge, ipcRenderer } = require('electron')

const on = (channel) => (cb) => {
  const h = (_e, v) => cb(v)
  ipcRenderer.on(channel, h)
  return () => ipcRenderer.removeListener(channel, h)
}

contextBridge.exposeInMainWorld('skinfairDesktop', {
  platform: process.platform,
  openLogs: () => ipcRenderer.invoke('open-logs'),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSettings: (patch) => ipcRenderer.invoke('settings:set', patch),
  toggleFullScreen: () => ipcRenderer.invoke('fullscreen:toggle'),
  onFullScreen: on('fullscreen-changed'),
  notify: (title, body) => ipcRenderer.invoke('notify', title, body),
  verifyPin: (pin) => ipcRenderer.invoke('pin:verify', pin),
  checkUpdates: () => ipcRenderer.invoke('updates:check'),
  installUpdate: () => ipcRenderer.invoke('updates:install'),
  installUpdateFile: () => ipcRenderer.invoke('updates:file'),
  onUpdate: on('update-status'),
  setTheme: (mode) => ipcRenderer.invoke('theme:set', mode),
  uiPrefs: (() => { try { return ipcRenderer.sendSync('prefs:get') } catch { return {} } })(),
  savePrefs: (patch) => ipcRenderer.invoke('prefs:set', patch),
  onRemoteStatus: on('remote-status'),
  retryRemote: () => ipcRenderer.invoke('remote:retry'),
  setZoom: (factor) => ipcRenderer.invoke('zoom:set', factor),
  onZoomStep: on('zoom-step'),
})
