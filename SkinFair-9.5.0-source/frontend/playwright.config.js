// End-to-end tests: start the real backend (serving the built UI) on a throw-away data folder, plus a second
// static server for the Android app's pages (they live on another address than the server, like in the app).
//   npm run build && npm run e2e
import { defineConfig } from '@playwright/test'
import os from 'os'
import path from 'path'

export const PORT = 8790
export const APP_PORT = 8791
// set once in the runner; test workers inherit it, so they read the same outbox the server writes
process.env.SKINFAIR_E2E_DIR ||= path.join(os.tmpdir(), `skinfair-e2e-${Date.now()}`)
export const DATA_DIR = process.env.SKINFAIR_E2E_DIR
export const VIDEO = path.join(DATA_DIR, 'qr-camera.y4m') // fake camera for the QR scan (written by the test)

export default defineConfig({
  testDir: './e2e',
  globalSetup: './e2e/global-setup.js',
  timeout: 240_000,
  retries: 0,
  workers: 1, // one backend, one database: run the flows one after another
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'off',
    viewport: { width: 1280, height: 860 },
    launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${VIDEO}`] },
  },
  webServer: [
    {
      command: `python3 -m uvicorn main:app --port ${PORT}`,
      cwd: path.resolve('..', 'backend'),
      url: `http://localhost:${PORT}/api/health/ready`,
      timeout: 240_000,
      reuseExistingServer: false,
      env: { DATA_DIR, STATIC_DIR: path.join(DATA_DIR, 'static'), ENV: 'development', AUTOMATION_ENABLED: '0',
        SMTP_HOST: '', REQUIRE_EMAIL_VERIFICATION: '1', ADMIN_EMAIL: 'admin@skinfair.ai', ADMIN_PASSWORD: 'Admin@123', ADMIN_NAME: 'Dr. Admin', PUBLIC_URL: `http://localhost:${PORT}`, E2E_DATA_DIR: DATA_DIR,
        // the app test serves the app's pages from another port (the real app uses http://localhost)
        CORS_ORIGINS: JSON.stringify([`http://localhost:${APP_PORT}`]) },
    },
    { command: `npx vite preview --port ${APP_PORT} --strictPort`, url: `http://localhost:${APP_PORT}`, timeout: 60_000, reuseExistingServer: false },
  ],
})
