import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import App from './App.jsx'
import { AuthProvider } from './context/AuthContext.jsx'
import { AssistantProvider } from './context/AssistantContext.jsx'
import { ThemeProvider } from './context/ThemeContext.jsx'
import { ToastProvider } from './context/ToastContext.jsx'
import { I18nProvider } from './i18n'
import ErrorBoundary from './components/ErrorBoundary.jsx'
import '@fontsource-variable/inter'
import '@fontsource-variable/urbanist'
import './index.css'
import { findServer, initNative, isNative } from './utils/native'
import { installNativeGeolocation } from './utils/nativeGeo'
import { initDisplay, initInsets } from './utils/display'
import { installTapFeedback } from './utils/feel'

// zoom and text weight chosen in Settings (before the first paint)
initDisplay()
initInsets()   // 10.0: exact status bar / gesture bar sizes on every phone
installTapFeedback()   // 10.0: a light vibration (and optional tick) on every tap

// phone app: precise location from the phone's own location service
if (isNative) installNativeGeolocation()

// the opening "AI engine starting" screen stays a moment and fades out over the app (instead of vanishing at once)
const BOOT_MIN_MS = 0   // 10.0: no boot card to show any more, just a background
const bootStart = performance.now()
const boot = document.getElementById('boot')
if (boot) document.body.appendChild(boot)   // keep it outside #root, which React replaces
const hideBoot = () => {
  if (!boot) return
  const wait = Math.max(0, BOOT_MIN_MS - (performance.now() - bootStart))
  setTimeout(() => { boot.classList.add('ai-boot-out'); setTimeout(() => boot.remove(), 260) }, wait)
}

// the Android app first loads its saved server address and sign-in (no-op elsewhere)
// 9.11: switch to a downloaded app update first (it reloads at start-up, never mid-task)
// 9.12 faster start: the update module is loaded only when an update is waiting, and the saved settings are read at
// the same time instead of after it
const pendingOta = (() => { try { return !!localStorage.getItem('sf_ota_pending') } catch { return false } })()
const ready = Promise.all([
  pendingOta ? import('./utils/ota').then((m) => m.otaBoot()).catch(() => {}) : null,
  initNative(),
])
ready.finally(() => setTimeout(hideBoot, 30))
ready.finally(() => ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BrowserRouter>
      <I18nProvider>
      <ThemeProvider>
        <ToastProvider>
          <ErrorBoundary>
            <AuthProvider>
              <AssistantProvider>
                <App />
              </AssistantProvider>
            </AuthProvider>
          </ErrorBoundary>
        </ToastProvider>
      </ThemeProvider>
      </I18nProvider>
    </BrowserRouter>
  </React.StrictMode>,
))

// phone app: check the server is still at its address, find it again if not (keeps the sign-in, no reload)
if (isNative) ready.then(() => findServer().then((r) => { if (r.ok && r.changed) window.dispatchEvent(new CustomEvent('skinfair:reconnected', { detail: r })) }).catch(() => {}))
