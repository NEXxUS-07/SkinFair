import axios from 'axios'
import { lostConnection } from './connection'
import { prepareImage } from './image'
import { cacheable, recall, remember, setOffline } from './offlineCache'
import { getAccessToken, getDeviceId, getRefreshToken, getServer, isNative, setTokens } from './native'

// Sessions use httpOnly cookies set by the API (access token: 15 min, refresh token: rotated on use).
// JavaScript never sees the tokens; it only echoes the readable CSRF cookie in a header on writes.
// Legacy bearer tokens from older versions are removed on load.
try { localStorage.removeItem('skinfair_token') } catch { /* private mode */ }

// Base URL: same origin by default (Vite proxy / FastAPI static / desktop app), or VITE_API_URL.
// In the Android app it is the server the user connected to (the PC on the Wi-Fi or a hosted server).
export const API_BASE = import.meta.env.VITE_API_URL || ''
export const apiBase = () => (isNative ? getServer() : API_BASE)

const api = axios.create({ baseURL: `${API_BASE}/api`, timeout: 120000, withCredentials: !isNative })

const readCookie = (name) => document.cookie.split('; ').find((c) => c.startsWith(`${name}=`))?.split('=')[1]
const UNSAFE = new Set(['post', 'put', 'patch', 'delete'])

api.interceptors.request.use((config) => {
  if (isNative) {
    // app: tokens in the Authorization header, no cookies, no CSRF
    config.baseURL = `${getServer()}/api`
    config.headers['X-Auth-Mode'] = 'token'
    config.headers['ngrok-skip-browser-warning'] = '1'   // the fixed ngrok address: no "visit site?" page
    if (getDeviceId()) config.headers['X-Device-Id'] = getDeviceId()
    const t = getAccessToken()
    if (t) config.headers.Authorization = `Bearer ${t}`
    return config
  }
  if (UNSAFE.has((config.method || 'get').toLowerCase())) {
    const csrf = readCookie('sf_csrf')
    if (csrf) config.headers['X-CSRF-Token'] = decodeURIComponent(csrf)
  }
  return config
})

// one refresh at a time; concurrent 401s wait for the same promise
let refreshing = null
export const refreshSession = () => {
  const body = isNative ? { refresh_token: getRefreshToken() } : null
  if (isNative && !body.refresh_token) return Promise.reject(new Error('signed out'))
  refreshing ||= api.post('/auth/refresh', body, { _noRetry: true }).finally(() => { setTimeout(() => { refreshing = null }, 0) })
  return refreshing
}
const NO_REFRESH = ['/auth/setup', '/auth/google/app-claim', '/public/', '/auth/passkeys/login', '/auth/login', '/auth/2fa/verify', '/auth/register', '/auth/refresh', '/auth/logout', '/auth/token', '/auth/verify-email',
  '/auth/forgot-password', '/auth/reset-password', '/auth/resend-verification']

api.interceptors.response.use(
  async (r) => {
    // app: keep the tokens the server returns on sign-in / refresh (saved before the sign-in counts as done)
    if (isNative && r.data && typeof r.data === 'object' && r.data.access_token) await setTokens(r.data.access_token, r.data.refresh_token ?? undefined)
    if (cacheable(r.config)) { remember(r.config, r.data); setOffline(false) }
    return r
  },
  async (error) => {
    const cfg = error.config || {}
    const status = error.response?.status
    // phone app, server not reachable: look for it again (keeps the sign-in)
    if (!error.response && isNative && error.code !== 'ECONNABORTED' && !cfg.url?.startsWith('/auth/logout')) lostConnection()
    // no connection: answer "read" requests from the copy kept on this device (offline history)
    if (!error.response && cacheable(cfg)) {
      const hit = recall(cfg)
      if (hit) { setOffline(true); return { data: hit.data, status: 200, headers: {}, config: cfg, offline: true, savedAt: hit.at } }
    }
    // this phone is waiting for an administrator's approval: show the waiting screen
    if (status === 403 && error.response?.data?.error?.code === 'device_pending') window.dispatchEvent(new Event('skinfair:device-pending'))
    if (status === 401 && !cfg._noRetry && !cfg._retried && !NO_REFRESH.some((p) => cfg.url?.startsWith(p))) {
      try {
        await refreshSession()
        return api({ ...cfg, _retried: true })
      } catch (e2) {
        // sign out only when the server really refused the sign-in, never because it could not be reached
        if (e2?.response || !isNative) window.dispatchEvent(new Event('skinfair:logout'))
        else { lostConnection(); return Promise.reject(e2) }   // "no connection", not "signed out"
      }
    }
    return Promise.reject(error)
  },
)

export const errorCode = (e) => e?.response?.data?.error?.code
export const errorMessage = (e) => {
  if (e?.response?.status === 429) return 'Many analyses at once. Please wait a few seconds and try again.'
  const err = e?.response?.data?.error
  if (err?.message) return err.message
  const d = e?.response?.data?.detail
  if (typeof d === 'string') return d
  if (Array.isArray(d)) return d.map((x) => x.msg).join(', ')
  if (e?.code === 'ECONNABORTED') return 'The request timed out — please try again.'
  if (!e?.response) {
    if (!navigator.onLine) return 'You are offline.'
    return isNative
      ? 'Cannot reach the SkinFair computer. It must be on and online with SkinFair open and "Phone from anywhere" switched on (or the phone on the same Wi-Fi). The app keeps trying by itself.'
      : 'Cannot reach the server. Is the backend running?'
  }
  return e?.message || 'Something went wrong'
}

export const mediaUrl = (u) => (!u ? null : /^(https?:|data:|blob:)/.test(u) ? u : `${apiBase()}${u}`)

export const authApi = {
  googleAppClaim: (secret) => api.post('/auth/google/app-claim', { secret }, { _noRetry: true, timeout: 15000 }).then((r) => r.data),
  googleIdToken: (idToken) => api.post('/auth/google/idtoken', { id_token: idToken }).then((r) => r.data),
  connectInfo: () => api.get('/connect-info', { timeout: 10000 }).then((r) => r.data),
  providers: () => api.get('/auth/providers').then((r) => r.data),
  login: (email, password) => api.post('/auth/login', { email, password }).then((r) => r.data),
  register: (body) => api.post('/auth/register', body).then((r) => r.data),
  setup: (body) => api.post('/auth/setup', body).then((r) => r.data),
  verifyEmail: (token) => api.post('/auth/verify-email', { token }).then((r) => r.data),
  resendVerification: (email) => api.post('/auth/resend-verification', { email }).then((r) => r.data),
  forgotPassword: (email) => api.post('/auth/forgot-password', { email }).then((r) => r.data),
  validateReset: (token) => api.get('/auth/reset-password/validate', { params: { token } }).then((r) => r.data),
  resetPassword: (token, password) => api.post('/auth/reset-password', { token, password }).then((r) => r.data),
  resetPasswordWithCode: (email, code, password) => api.post('/auth/reset-password', { email, code, password }).then((r) => r.data),
  logout: () => api.post('/auth/logout', isNative ? { refresh_token: getRefreshToken() } : null).finally(() => isNative && setTokens(null, null)),
  logoutAll: () => api.post('/auth/logout-all').then((r) => r.data),
  sessions: () => api.get('/auth/sessions').then((r) => r.data),
  revokeSession: (id) => api.delete(`/auth/sessions/${id}`),
  me: () => api.get('/auth/me', { timeout: 20000 }).then((r) => r.data),   // fails fast if the server is away (the app then reconnects)
  updateMe: (body) => api.patch('/auth/me', body).then((r) => r.data),
  uploadAvatar: (file) => { const fd = new FormData(); fd.append('file', file); return api.post('/auth/me/avatar', fd).then((r) => r.data) },
  removeAvatar: () => api.delete('/auth/me/avatar').then((r) => r.data),
  changePassword: (body) => api.post('/auth/change-password', body),
  googleUrl: () => `${apiBase()}/api/auth/google/login`,
  verify2fa: (body) => api.post('/auth/2fa/verify', body).then((r) => r.data),
  twofa: () => api.get('/auth/2fa').then((r) => r.data),
  twofaSetup: (password) => api.post('/auth/2fa/setup', { password }).then((r) => r.data),
  twofaEnable: (code) => api.post('/auth/2fa/enable', { code }).then((r) => r.data),
  twofaDisable: (password, code) => api.post('/auth/2fa/disable', { password, code }).then((r) => r.data),
  twofaRecoveryCodes: (code) => api.post('/auth/2fa/recovery-codes', { code }).then((r) => r.data),
  activity: () => api.get('/auth/activity').then((r) => r.data),
  sendEmailCode: (mfa_token) => api.post('/auth/2fa/email/send', mfa_token && mfa_token !== 'cookie' ? { mfa_token } : {}).then((r) => r.data),
  email2faSetup: (password) => api.post('/auth/2fa/email/setup', { password }).then((r) => r.data),
  email2faEnable: (code) => api.post('/auth/2fa/email/enable', { code }).then((r) => r.data),
  email2faDisable: (password) => api.post('/auth/2fa/email/disable', { password }).then((r) => r.data),
  forgetDevice: (id) => api.delete(`/auth/2fa/trusted/${id}`),
  forgetAllDevices: () => api.delete('/auth/2fa/trusted'),
  features: () => api.get('/auth/features').then((r) => r.data),
  impersonate: (id) => api.post(`/auth/impersonate/${id}`).then((r) => r.data),
  exitImpersonation: () => api.post('/auth/impersonation/exit').then((r) => r.data),
}

export const adminApi = {
  usage: (days = 30) => api.get('/admin/usage', { params: { days } }).then((r) => r.data),
  announce: (body) => api.post('/admin/announce', body).then((r) => r.data),
  users: () => api.get('/admin/users').then((r) => r.data),
  update: (id, body) => api.patch(`/admin/users/${id}`, body).then((r) => r.data),
  outbox: () => api.get('/admin/outbox').then((r) => r.data),
  outboxUrl: (id) => `${apiBase()}/api/admin/outbox/${encodeURIComponent(id)}`,
  audit: (params) => api.get('/admin/audit', { params }).then((r) => r.data),
  auditExport: (params) => api.get('/admin/audit/export', { params, responseType: 'blob' }).then((r) => r.data),
  createUser: (body) => api.post('/admin/users', body).then((r) => r.data),
  deleteUser: (id, confirm_email) => api.delete(`/admin/users/${id}`, { data: { confirm_email } }),
  resetPassword: (id, mode) => api.post(`/admin/users/${id}/reset-password`, { mode }).then((r) => r.data),
  signOut: (id) => api.post(`/admin/users/${id}/sign-out`).then((r) => r.data),
  mail: () => api.get('/admin/mail').then((r) => r.data),
  saveMail: (body) => api.put('/admin/mail', body).then((r) => r.data),
  saveGoogleClient: (body) => api.put('/admin/mail/google/client', body).then((r) => r.data),
  googleStart: () => api.post('/admin/mail/google/start').then((r) => r.data),
  googleDisconnect: () => api.post('/admin/mail/google/disconnect').then((r) => r.data),
  checkMail: () => api.post('/admin/mail/check', null, { timeout: 60000 }).then((r) => r.data),
  testMail: (body) => api.post('/admin/mail/test', body, { timeout: 60000 }).then((r) => r.data),
  emailLog: (params) => api.get('/admin/email-log', { params }).then((r) => r.data),
  retryEmail: (id) => api.post(`/admin/email-log/${id}/retry`, null, { timeout: 60000 }).then((r) => r.data),
  system: () => api.get('/admin/system').then((r) => r.data),
  setOnnx: (enabled) => api.put('/admin/system/onnx', { enabled }, { timeout: 180000 }).then((r) => r.data),
  logs: (params) => api.get('/admin/logs', { params }).then((r) => r.data),
  backups: () => api.get('/admin/backups').then((r) => r.data),
  createBackup: () => api.post('/admin/backups', null, { timeout: 300000 }).then((r) => r.data),
  backupBlob: (name) => api.get(`/admin/backups/${encodeURIComponent(name)}`, { responseType: 'blob', timeout: 300000 }).then((r) => r.data),
  restoreBackup: (name) => api.post(`/admin/backups/${encodeURIComponent(name)}/restore`, { confirm: 'RESTORE' }, { timeout: 300000 }).then((r) => r.data),
  restoreUpload: (file) => {
    const fd = new FormData()
    fd.append('file', file)
    return api.post('/admin/backups-upload/restore', fd, { params: { confirm: 'RESTORE' }, timeout: 300000 }).then((r) => r.data)
  },
  rateLimits: (hours = 24) => api.get('/admin/rate-limits', { params: { hours } }).then((r) => r.data),
  ollama: () => api.get('/admin/ollama').then((r) => r.data),
  ping: () => api.get('/admin/ping').then((r) => r.data),
  network: () => api.get('/admin/network').then((r) => r.data),
  saveNetwork: (body) => api.put('/admin/network', body).then((r) => r.data),
  panderm: () => api.get('/admin/panderm').then((r) => r.data),
  downloadPanderm: () => api.post('/admin/panderm/download').then((r) => r.data),
  saveOllama: (body) => api.put('/admin/ollama', body).then((r) => r.data),
  testOllama: (base_url) => api.post('/admin/ollama/test', { base_url }, { timeout: 30000 }).then((r) => r.data),
  evaluateOllama: (body) => api.post('/admin/ollama/evaluate', body).then((r) => r.data),
  activityCsv: (days) => api.get('/admin/activity/export', { params: { days }, responseType: 'blob' }).then((r) => r.data),
  activity: (params) => api.get('/admin/activity', { params }).then((r) => r.data),
  alerts: () => api.get('/admin/alerts').then((r) => r.data),
  saveAlerts: (body) => api.put('/admin/alerts', body).then((r) => r.data),
  testAlert: () => api.post('/admin/alerts/test').then((r) => r.data),
  demoStatus: () => api.get('/admin/demo-data').then((r) => r.data),
  demoLoad: () => api.post('/admin/demo-data', null, { timeout: 300000 }).then((r) => r.data),
  demoRemove: () => api.delete('/admin/demo-data').then((r) => r.data),
  deletePatientRecords: () => api.post('/admin/delete-patient-records', { confirm: 'DELETE PATIENT RECORDS' }, { timeout: 300000 }).then((r) => r.data),
  push: () => api.get('/admin/push').then((r) => r.data),
  setPush: (service_account) => api.put('/admin/push', { service_account }).then((r) => r.data),
  clearPush: () => api.delete('/admin/push').then((r) => r.data),
  testPush: () => api.post('/admin/push/test').then((r) => r.data),
  monitor: (minutes = 60) => api.get('/admin/monitor', { params: { minutes } }).then((r) => r.data),
  backupCopy: () => api.get('/admin/backups-copy').then((r) => r.data),
  setBackupCopy: (body) => api.put('/admin/backups-copy', body).then((r) => r.data),
  restoreBackupCopy: (name) => api.post(`/admin/backups-copy/${encodeURIComponent(name)}/restore`, { confirm: 'RESTORE' }, { timeout: 300000 }).then((r) => r.data),
  factoryReset: () => api.post('/admin/factory-reset', { confirm: 'DELETE EVERYTHING' }, { timeout: 300000 }).then((r) => r.data),
  security: (days = 7) => api.get('/admin/security', { params: { days } }).then((r) => r.data),
  revokeSession: (id) => api.delete(`/admin/sessions/${id}`),
  policy: () => api.get('/admin/policy').then((r) => r.data),
  savePolicy: (body) => api.put('/admin/policy', body).then((r) => r.data),
  features: () => api.get('/admin/features').then((r) => r.data),
  saveFeatures: (body) => api.put('/admin/features', body).then((r) => r.data),
}

export const download = (blob, filename) => {
  const url = URL.createObjectURL(blob)
  const a = Object.assign(document.createElement('a'), { href: url, download: filename })
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export const automationApi = {
  list: () => api.get('/automations').then((r) => r.data),
  runs: (params) => api.get('/automations/runs', { params }).then((r) => r.data),
  update: (key, body) => api.patch(`/automations/${key}`, body).then((r) => r.data),
  run: (key) => api.post(`/automations/${key}/run`, null, { timeout: 300000 }).then((r) => r.data),
}

// a busy moment (too many analyses at once) or the engine repairing itself: wait and try again by itself
async function withRetry(fn, tries = 3) {
  for (let i = 0; ; i++) {
    try { return await fn() } catch (e) {
      const st = e?.response?.status
      if (i + 1 >= tries || (st !== 429 && st !== 503)) throw e
      const after = Number(e.response.headers?.['retry-after']) || (st === 503 ? 4 : 6)
      await new Promise((r) => setTimeout(r, Math.min(after, 20) * 1000))
    }
  }
}

export const predictApi = {
  predict: async (file, meta = {}, onUploadProgress) => {
    const f = await prepareImage(file)
    return withRetry(() => {
      const fd = new FormData()
      fd.append('file', f, f.name || 'photo.jpg')
      Object.entries(meta).forEach(([k, v]) => v !== '' && v != null && fd.append(k, v))
      return api.post('/predict', fd, { onUploadProgress }).then((r) => r.data)
    })
  },
  check: async (file, signal) => {
    const fd = new FormData()
    const f = await prepareImage(file)
    fd.append('file', f, f.name || 'photo.jpg')
    return api.post('/predict/check', fd, { signal, timeout: 20000 }).then((r) => r.data)
  },
  live: (blob, signal) => {
    const fd = new FormData()
    fd.append('file', blob, 'frame.jpg')
    return api.post('/predict/live', fd, { signal, timeout: 15000 }).then((r) => r.data)
  },
  similar: (image, kind) => api.get('/predict/similar', { params: { image, kind } }).then((r) => r.data.similar),
}

export const historyApi = {
  list: (params) => api.get('/history', { params }).then((r) => r.data),
  get: (id) => api.get(`/history/${id}`).then((r) => r.data),
  save: (id, body) => api.patch(`/history/${id}`, body).then((r) => r.data),
  shap: (id) => api.post(`/history/${id}/shap`, null, { timeout: 120000 }).then((r) => r.data),
  remove: (id) => api.delete(`/history/${id}`),
  patients: () => api.get('/history/patients').then((r) => r.data),
  timeline: (patient_ref) => api.get('/history/timeline', { params: { patient_ref } }).then((r) => r.data),
  spotReminders: (patient_ref) => api.get('/spot-reminders', { params: { patient_ref } }).then((r) => r.data),
  setSpotReminder: (body) => api.put('/spot-reminders', body).then((r) => r.data),
  compare: (a, b) => api.post('/history/compare', { a, b }, { timeout: 60000 }).then((r) => r.data),
  exportCsv: (params) => api.get('/history/export', { params, responseType: 'blob' }).then((r) => r.data),
}

export const reviewApi = {
  get: (id) => api.get(`/history/${id}/review`).then((r) => r.data),
  save: (id, body) => api.post(`/history/${id}/review`, body).then((r) => r.data),
  queue: (params) => api.get('/reviews/queue', { params }).then((r) => r.data),
  performance: (source) => api.get('/reviews/performance', { params: source ? { source } : {} }).then((r) => r.data),
  trainingExport: (source = 'histopathology') => api.get('/reviews/training-export.csv', { params: { source }, responseType: 'blob' }).then((r) => r.data),
  reviewers: () => api.get('/reviewers').then((r) => r.data),
  assign: (id, user_id) => api.post(`/history/${id}/assign`, { user_id }).then((r) => r.data),
  verification: (id) => api.get(`/history/${id}/verification`).then((r) => r.data),
  spots: (id) => api.get(`/history/${id}/spots`, { timeout: 60000 }).then((r) => r.data),
  reportPdf: (id) => api.get(`/history/${id}/report.pdf`, { responseType: 'blob', timeout: 60000 }).then((r) => r.data),
  fairness: () => api.get('/reviews/fairness').then((r) => r.data),
  abcde: (id, fieldMm) => api.get(`/history/${id}/abcde`, { params: fieldMm ? { field_mm: fieldMm } : {}, timeout: 60000 }).then((r) => r.data),
  setSkinType: (id, skin_type) => api.put(`/history/${id}/skin-type`, { skin_type }).then((r) => r.data),
  verifyPublic: (id, c) => api.get(`/public/verify/${id}`, { params: { c } }).then((r) => r.data),
}

export const remotecamApi = {
  start: () => api.post('/remotecam/sessions').then((r) => r.data),
  active: () => api.get('/remotecam/sessions/active').then((r) => r.data),
  stop: (sid) => api.delete(`/remotecam/sessions/${sid}`).then((r) => r.data),
  join: (sid) => api.post(`/remotecam/${sid}/join`).then((r) => r.data),
  frame: (sid, blob) => { const fd = new FormData(); fd.append('file', blob, 'f.jpg'); return api.post(`/remotecam/${sid}/frame`, fd, { timeout: 8000 }).then((r) => r.data) },
  capture: (sid) => api.post(`/remotecam/${sid}/capture-request`).then((r) => r.data),
  frameBlob: (sid) => api.get(`/remotecam/${sid}/frame.jpg`, { responseType: 'blob', timeout: 8000 }).then((r) => r.data),
}

export const appointmentApi = {
  doctors: () => api.get('/appointments/doctors').then((r) => r.data),
  list: (scope = 'all') => api.get('/appointments', { params: { scope } }).then((r) => r.data),
  get: (id) => api.get(`/appointments/${id}`).then((r) => r.data),
  request: (body) => api.post('/appointments', body).then((r) => r.data),
  schedule: (id, body) => api.post(`/appointments/${id}/schedule`, body).then((r) => r.data),
  decline: (id, note) => api.post(`/appointments/${id}/decline`, { note }).then((r) => r.data),
  cancel: (id, note) => api.post(`/appointments/${id}/cancel`, { note }).then((r) => r.data),
  done: (id) => api.post(`/appointments/${id}/done`).then((r) => r.data),
  book: (body) => api.post('/appointments/book', body).then((r) => r.data),
  call: (body) => api.post('/appointments/call', body).then((r) => r.data),
  slots: (doctorId, days = 7) => api.get('/appointments/slots', { params: { doctor_id: doctorId, days } }).then((r) => r.data),
  bookSlot: (body) => api.post('/appointments/book-slot', body).then((r) => r.data),
  calendar: (id) => api.get(`/appointments/${id}/calendar.ics`, { responseType: 'blob' }).then((r) => r.data),
}

export const chatApi = {
  inbox: () => api.get('/cases/inbox').then((r) => r.data),
  unread: () => api.get('/cases/unread').then((r) => r.data),
  messages: (pid) => api.get(`/cases/${pid}/messages`).then((r) => r.data),
  send: (pid, body, photo) => {
    const fd = new FormData()
    if (body) fd.append('body', body)
    if (photo) fd.append('photo', photo, photo.name || 'photo.jpg')
    return api.post(`/cases/${pid}/messages`, fd).then((r) => r.data)
  },
  photo: (pid, mid) => api.get(`/cases/${pid}/messages/${mid}/photo`, { responseType: 'blob' }).then((r) => r.data),
  remove: (pid, mid) => api.delete(`/cases/${pid}/messages/${mid}`).then((r) => r.data),
}

export const dmApi = {
  threads: (q) => api.get('/messages/threads', { params: q ? { q } : {} }).then((r) => r.data),
  contacts: (q) => api.get('/messages/contacts', { params: { q } }).then((r) => r.data),
  unread: () => api.get('/messages/unread').then((r) => r.data),
  conversation: (uid) => api.get(`/messages/${uid}`).then((r) => r.data),
  send: (uid, { body, photo, predictionId, diagnosis } = {}) => {
    const fd = new FormData()
    if (body) fd.append('body', body)
    if (photo) fd.append('photo', photo, photo.name || 'photo.jpg')
    if (predictionId) fd.append('prediction_id', predictionId)
    if (diagnosis) fd.append('diagnosis', JSON.stringify(diagnosis))
    return api.post(`/messages/${uid}`, fd).then((r) => r.data)
  },
  typing: (uid) => api.post(`/messages/${uid}/typing`).catch(() => {}),
  alert: (uid, payload) => api.post(`/messages/${uid}/alert`, payload).then((r) => r.data),
  ack: (uid, mid) => api.post(`/messages/${uid}/${mid}/ack`).then((r) => r.data),
  pendingAlerts: () => api.get('/messages/alerts/pending').then((r) => r.data),
  doctors: (uid) => api.get(`/messages/${uid}/doctors`).then((r) => r.data),
  assign: (uid, doctorId) => api.post(`/messages/${uid}/assign`, { doctor_id: doctorId || null }).then((r) => r.data),
  photo: (uid, mid) => api.get(`/messages/${uid}/${mid}/photo`, { responseType: 'blob' }).then((r) => r.data),
  remove: (uid, mid) => api.delete(`/messages/${uid}/${mid}`).then((r) => r.data),
}

export const myDataApi = {
  export: () => api.get('/me/export', { responseType: 'blob', timeout: 300000 }).then((r) => r.data),
}

export const recheckApi = {
  list: () => api.get('/rechecks').then((r) => r.data),
  add: (kind, analysisId, weeks) => api.post('/rechecks', { kind, analysis_id: analysisId, weeks }).then((r) => r.data),
  done: (id) => api.delete(`/rechecks/${id}`),
}

export const diaryApi = {
  list: (userId) => api.get('/diary', { params: { user_id: userId || undefined } }).then((r) => r.data),
  add: (body) => api.post('/diary', body).then((r) => r.data),
  remove: (id) => api.delete(`/diary/${id}`),
}

export const moleApi = {
  list: (patient_ref) => api.get('/moles', { params: patient_ref ? { patient_ref } : {} }).then((r) => r.data),
  get: (id) => api.get(`/moles/${id}`).then((r) => r.data),
  create: (body) => api.post('/moles', body).then((r) => r.data),
  update: (id, body) => api.patch(`/moles/${id}`, body).then((r) => r.data),
  remove: (id) => api.delete(`/moles/${id}`),
}

export const skinApi = {
  recent: (limit = 1, extra = {}) => api.get('/skin-analyses', { params: { limit, ...extra } }).then((r) => r.data),
  remove: (id) => api.delete(`/skin-analyses/${id}`),
  pdf: (id) => api.get(`/skin-analyses/${id}/pdf`, { responseType: 'blob', timeout: 60000 }).then((r) => r.data),
}

export const notificationApi = {
  list: (params) => api.get('/notifications', { params }).then((r) => r.data),
  read: (body) => api.post('/notifications/read', body).then((r) => r.data),
  clear: () => api.delete('/notifications').then((r) => r.data),
  deviceToken: () => api.post('/notifications/device-token').then((r) => r.data),
}

export const pushApi = {
  register: (token) => api.post('/auth/push/register', { token, platform: 'android' }).then((r) => r.data),
}

export const annotationApi = {
  get: (id) => api.get(`/history/${id}/annotations`).then((r) => r.data),
  save: (id, items) => api.put(`/history/${id}/annotations`, { items }).then((r) => r.data),
}

export const shareApi = {
  create: (id, body) => api.post(`/history/${id}/shares`, body).then((r) => r.data),
  list: (id) => api.get(`/history/${id}/shares`).then((r) => r.data),
  revoke: (sid) => api.delete(`/shares/${sid}`),
  open: (token, password) => api.post(`/public/share/${encodeURIComponent(token)}`, { password: password || null }).then((r) => r.data),
  opinion: (token, body) => api.post(`/public/share/${encodeURIComponent(token)}/opinion`, body).then((r) => r.data),
}

export const passkeyApi = {
  list: () => api.get('/auth/passkeys').then((r) => r.data),
  registerOptions: () => api.post('/auth/passkeys/register/options').then((r) => r.data),
  registerVerify: (credential, name) => api.post('/auth/passkeys/register/verify', { credential, name }).then((r) => r.data),
  remove: (id) => api.delete(`/auth/passkeys/${id}`),
  loginOptions: () => api.post('/auth/passkeys/login/options').then((r) => r.data),
  loginVerify: (credential) => api.post('/auth/passkeys/login/verify', { credential }).then((r) => r.data),
}

export const metricsApi = {
  fairness: () => api.get('/metrics/fairness').then((r) => r.data),
  dashboard: () => api.get('/dashboard/stats').then((r) => r.data),
  today: () => api.get('/dashboard/today').then((r) => r.data),
  model: () => api.get('/metrics/model').then((r) => r.data),
  reliability: () => api.get('/metrics/reliability').then((r) => r.data),
  health: () => api.get('/health').then((r) => r.data),
}

const form = (o) => { const f = new FormData(); Object.entries(o).forEach(([k, v]) => { if (v !== undefined && v !== null && v !== '') f.append(k, v) }); return f }
// 9.8: hair & scalp, wounds & burns (with the healing chart)
export const checksApi = {
  available: () => api.get('/checks/available').then((r) => r.data),
  scalp: (file) => api.post('/checks/scalp', form({ file }), { timeout: 120000 }).then((r) => r.data),
  wound: (file, o = {}) => api.post('/checks/wound', form({ file, ...o }), { timeout: 120000 }).then((r) => r.data),
  wounds: () => api.get('/checks/wounds').then((r) => r.data),
  removeWound: (id) => api.delete(`/checks/wounds/${id}`),
  // 9.9: find a scale sticker, ruler or coin (coin_mm = its width) in the photo
  scale: (file, coin_mm) => api.post('/checks/scale', form({ file, coin_mm }), { timeout: 60000 }).then((r) => r.data),
}
// 9.8: extra AI models added by the super admin (ONNX + manifest)
export const pluginApi = {
  list: () => api.get('/plugins').then((r) => r.data),
  upload: (model, manifest) => api.post('/plugins', form({ model, manifest }), { timeout: 600000 }).then((r) => r.data),
  setEnabled: (id, enabled) => api.patch(`/plugins/${id}`, { enabled }).then((r) => r.data),
  remove: (id) => api.delete(`/plugins/${id}`),
  // 9.9 marketplace: catalogues, versions (use one, roll back), compare on labelled photos
  catalog: () => api.get('/plugins/catalog', { timeout: 30000 }).then((r) => r.data),
  addSource: (url) => api.post('/plugins/catalog/sources', { url }).then((r) => r.data),
  removeSource: (url) => api.delete('/plugins/catalog/sources', { params: { url } }).then((r) => r.data),
  install: (source, key) => api.post('/plugins/catalog/install', { source, key }, { timeout: 600000 }).then((r) => r.data),
  versions: () => api.get('/plugins/versions').then((r) => r.data),
  use: (id) => api.post(`/plugins/${id}/use`).then((r) => r.data),
  compare: (ids, testset) => api.post('/plugins/compare', form({ ids: ids.join(','), testset }), { timeout: 600000 }).then((r) => r.data),
  run: (image, kind, only) => api.post('/plugins/run', form({ image, kind, only }), { timeout: 120000 }).then((r) => r.data),
}

export const conditionsApi = {
  list: () => api.get('/conditions').then((r) => r.data),
  get: (key) => api.get(`/conditions/${encodeURIComponent(key)}`).then((r) => r.data),
  images: (slug) => api.get(`/conditions/${encodeURIComponent(slug)}/images`).then((r) => r.data),
  imageSearch: (q) => api.get('/conditions/image-search', { params: { q }, timeout: 30000 }).then((r) => r.data),
  medicinePhotos: () => api.get('/conditions/medicine-photos', { timeout: 30000 }).then((r) => r.data),
}

export const assistantApi = {
  chat: (message, context, history) => api.post('/assistant/chat', { message, context, history }).then((r) => r.data),
  status: () => api.get('/assistant/status').then((r) => r.data),
  summary: (prediction_id, audience) => api.post('/assistant/summary', { prediction_id, audience }, { timeout: 180000 }).then((r) => r.data),
}

export const careApi = {
  nearby: (lat, lon, radius_km = 5) => api.get('/care/nearby', { params: { lat, lon, radius_km }, timeout: 90000 }).then((r) => r.data),
  geocode: (q) => api.get('/care/geocode', { params: { q } }).then((r) => r.data),
  locate: () => api.get('/care/locate', { timeout: 20000 }).then((r) => r.data),
  shareLocation: (lat, lon, accuracy) => api.post('/care/my-location', { lat, lon, accuracy }).then((r) => r.data),
  phoneLocation: () => api.get('/care/my-location').then((r) => r.data),
  uv: (lat, lon) => api.get('/care/uv', { params: { lat, lon }, timeout: 15000 }).then((r) => r.data),
  weather: (lat, lon) => api.get('/care/weather', { params: { lat, lon, tz: (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone } catch { return 'UTC' } })() }, timeout: 15000 }).then((r) => r.data),
  askPhoneLocation: () => api.post('/care/my-location/request').then((r) => r.data),
  stopSharing: () => api.delete('/care/my-location').then((r) => r.data),
  reverse: (lat, lon) => api.get('/care/reverse', { params: { lat, lon } }).then((r) => r.data),
}

export const generateApi = {
  generate: (body) => api.post('/generate', body).then((r) => r.data),
  recent: (params) => api.get('/generate/recent', { params }).then((r) => r.data),
}

export default api

// ---- 10.0 face skin analysis, ingredient checker, 3D scan, payments ----
const formOf = (fields) => { const f = new FormData(); for (const [k, v] of Object.entries(fields)) if (v !== undefined && v !== null) f.append(k, v); return f }
export const faceApi = {
  analyse: (file, opts = {}) => api.post('/face/analyse', formOf({ file, sensitive: !!opts.sensitive, pregnant: !!opts.pregnant }), { timeout: 60000 }).then((r) => r.data),
  list: (everyone) => api.get('/face/scans', { params: everyone ? { everyone: true } : {} }).then((r) => r.data),
  remove: (id) => api.delete(`/face/scans/${id}`),
}
export const ingredientApi = {
  read: (file) => api.post('/ingredients/read', formOf({ file }), { timeout: 60000 }).then((r) => r.data),
  check: (body) => api.post('/ingredients/check', body).then((r) => r.data),
  list: () => api.get('/ingredients/checks').then((r) => r.data),
  get: (id) => api.get(`/ingredients/checks/${id}`).then((r) => r.data),
  remove: (id) => api.delete(`/ingredients/checks/${id}`),
  setAllergies: (allergies) => api.put('/ingredients/allergies', { allergies }).then((r) => r.data),
  barcode: (code) => api.get(`/ingredients/barcode/${encodeURIComponent(code)}`).then((r) => r.data),
}
export const weatherApi = {
  get: (lat, lon) => api.get('/weather', { params: { lat: Math.round(lat * 10) / 10, lon: Math.round(lon * 10) / 10 } }).then((r) => r.data),
}
export const scan3dApi = {
  scan: (files, opts = {}) => {
    const f = new FormData()
    files.forEach((x, i) => f.append('files', x, x.name || `photo${i}.jpg`))
    if (opts.label) f.append('label', opts.label)
    if (opts.coinMm) f.append('coin_mm', opts.coinMm)
    return api.post('/scan3d', f, { timeout: 120000 }).then((r) => r.data)
  },
  list: () => api.get('/scan3d').then((r) => r.data),
  remove: (id) => api.delete(`/scan3d/${id}`),
}
export const payApi = {
  config: () => api.get('/payments/config').then((r) => r.data),
  order: (purpose, ref) => api.post('/payments/orders', { purpose, ref }).then((r) => r.data),
  status: (id) => api.get(`/payments/orders/${id}`).then((r) => r.data),
  testPay: (id) => api.post(`/payments/orders/${id}/test-pay`).then((r) => r.data),
  mine: (params = {}) => api.get('/payments/orders', { params }).then((r) => r.data),
  admin: () => api.get('/payments/admin').then((r) => r.data),
  saveAdmin: (body) => api.put('/payments/admin', body).then((r) => r.data),
  check: () => api.post('/payments/admin/check').then((r) => r.data),
}
export const money = (minor, cur = 'INR') => { try { return new Intl.NumberFormat(undefined, { style: 'currency', currency: cur }).format((minor || 0) / 100) } catch { return `${cur} ${((minor || 0) / 100).toFixed(2)}` } }
