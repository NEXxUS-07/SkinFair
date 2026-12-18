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
import { initDisplay } from './utils/display'

// zoom and text weight chosen in Settings (before the first paint)
initDisplay()

// phone app: precise location from the phone's own location service
if (isNative) installNativeGeolocation()

// the opening "AI engine starting" screen stays a moment and fades out over the app (instead of vanishing at once)
const BOOT_MIN_MS = isNative ? 550 : 500
const bootStart = performance.now()
const boot = document.getElementById('boot')
if (boot) document.body.appendChild(boot)   // keep it outside #root, which React replaces
const hideBoot = () => {
  if (!boot) return
  const wait = Math.max(0, BOOT_MIN_MS - (performance.now() - bootStart))
  setTimeout(() => { boot.classList.add('ai-boot-out'); setTimeout(() => boot.remove(), 320) }, wait)
}

// the Android app first loads its saved server address and sign-in (no-op elsewhere)
const ready = initNative()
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

// Retire old service-worker caches that could contain photos and private history.
if (typeof caches !== 'undefined') {
  for (const key of ['images', 'api-read']) caches.delete(key).catch(() => {})
}
