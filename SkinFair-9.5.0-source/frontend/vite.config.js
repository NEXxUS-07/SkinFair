import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

import { existsSync, readFileSync, writeFileSync } from 'fs'
import { resolve } from 'path'

const API = process.env.VITE_PROXY_TARGET || 'http://localhost:8000'
// Push notifications are switched on in the phone app only when it is built with a Firebase google-services.json
// (registering without it would crash the app on Android).
const PUSH = existsSync('android/app/google-services.json')
// 9.11 over-the-air updates: every build gets an id; the server offers dist/ as an update bundle with this id, and
// the phone app takes it when its own id is different (and its native app is new enough)
const WEB_BUILD = `${JSON.parse(readFileSync('package.json', 'utf8')).version}-${Date.now().toString(36)}`
const MIN_NATIVE = 100000   // versionCode of the oldest Android app this web bundle runs on (native plugins it needs)
const buildInfo = () => ({ name: 'sf-build-info', closeBundle() {
  writeFileSync(resolve('dist', 'build.json'), JSON.stringify({ build: WEB_BUILD, min_native: MIN_NATIVE }))
} })

export default defineConfig({
  define: { __PUSH_ENABLED__: JSON.stringify(PUSH), __WEB_BUILD__: JSON.stringify(WEB_BUILD) },
  plugins: [
    react(),
    buildInfo(),
    VitePWA({
      registerType: 'prompt', // the UI shows "new version available - Reload"
      injectRegister: false,
      includeAssets: ['favicon.svg', 'favicon.ico', 'theme-init.js', 'icons/apple-touch-icon.png'],   // 10.2: iPhone splash pictures load only on iPhones, not precached for everyone
      manifest: {
        id: '/',
        name: 'SkinFair',
        short_name: 'SkinFair',
        description: 'Fair, explainable skin-lesion analysis: AI screening, live camera, lesion tracking and care finder.',
        start_url: '/?source=pwa',
        scope: '/',
        display: 'standalone',
        display_override: ['window-controls-overlay', 'standalone'],
        orientation: 'any',
        background_color: '#F4F6F6',
        theme_color: '#F4F6F6',
        categories: ['medical', 'health', 'productivity'],
        icons: [
          ...[48, 72, 96, 128, 144, 152, 192, 256, 384, 512].map((s) => ({ src: `/icons/icon-${s}.png`, sizes: `${s}x${s}`, type: 'image/png', purpose: 'any' })),
          { src: '/icons/maskable-192.png', sizes: '192x192', type: 'image/png', purpose: 'maskable' },
          { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
        shortcuts: [
          { name: 'New analysis', url: '/predict', icons: [{ src: '/icons/icon-96.png', sizes: '96x96' }] },
          { name: 'Live camera', url: '/live', icons: [{ src: '/icons/icon-96.png', sizes: '96x96' }] },
          { name: 'Find care nearby', url: '/care', icons: [{ src: '/icons/icon-96.png', sizes: '96x96' }] },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,ico,woff2}'],
        globIgnores: ['splash/**'],
        maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
        navigateFallback: '/index.html',
        // never serve API calls, uploads or auth redirects from the app shell
        // /get-app and /download are server pages (the QR code opens them): the app shell must not hide them
        navigateFallbackDenylist: [/^\/api\//, /^\/static\//, /^\/docs/, /^\/redoc/, /^\/openapi\.json/, /^\/health/, /^\/get-app/, /^\/download\//, /^\/gallery\//, /^\/similar\//],
        cleanupOutdatedCaches: true,
        runtimeCaching: [
          { // read-only reference data stays usable offline (network first, cached copy as fallback)
            urlPattern: ({ url, request }) => request.method === 'GET' && /^\/api\/(conditions|metrics|dashboard\/stats|history)/.test(url.pathname),
            handler: 'NetworkFirst',
            options: { cacheName: 'api-read', networkTimeoutSeconds: 6, expiration: { maxEntries: 80, maxAgeSeconds: 7 * 86400 } },
          },
          {
            urlPattern: ({ url }) => /^\/static\/(uploads|explanations|generated|results)\//.test(url.pathname),
            handler: 'CacheFirst',
            options: { cacheName: 'images', expiration: { maxEntries: 300, maxAgeSeconds: 30 * 86400 } },
          },
          {
            urlPattern: ({ url }) => /tile\.openstreetmap\.org$/.test(url.hostname),
            handler: 'StaleWhileRevalidate',
            options: { cacheName: 'map-tiles', expiration: { maxEntries: 400, maxAgeSeconds: 14 * 86400 } },
          },
        ],
      },
      devOptions: { enabled: false },
    }),
  ],
  server: {
    port: 5173,
    proxy: { '/api': API, '/static': API, '/gallery': API },
  },
  build: {
    chunkSizeWarningLimit: 700,
    rollupOptions: {
      output: {
        manualChunks: {
          react: ['react', 'react-dom', 'react-router-dom'],
          charts: ['recharts'],
        },
      },
    },
  },
  test: { environment: 'jsdom', include: ['src/**/*.test.{js,jsx}'] },
})
