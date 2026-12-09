// The Android app's code path, run in Chromium with a phone screen: Capacitor runs as a custom platform
// (its plugins use their web versions), the camera is a fake
// video showing the QR code that the desktop app displays, and the location is set by the browser.
// Flow: scan QR → connect → sign in (tokens, not cookies) → analysis → report → Back → Find Care → offline check.
import { expect, test } from '@playwright/test'
import path from 'path'
import { APP_PORT, PORT } from '../playwright.config'

const SERVER = `http://localhost:${PORT}`
const APP = `http://localhost:${APP_PORT}`
const SAMPLE = path.resolve('..', 'backend', 'tests', 'assets', 'mel_sample.jpg')

// Capacitor in "custom platform" mode: the app code takes its Android paths, and the plugins use their
// built-in web versions (Preferences → localStorage "CapacitorStorage.*").
const FAKE_CAPACITOR = () => { window.CapacitorCustomPlatform = { name: 'android-sim', plugins: {} } }
// (named android-sim, not android: the plugins' Android code forwards to the phone's native layer, absent here)

test.use({
  viewport: { width: 412, height: 915 }, // a typical Android phone
  isMobile: true,
  hasTouch: true,
  userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36',
  geolocation: { latitude: 19.076, longitude: 72.8777 },
  permissions: ['geolocation', 'camera'],
})

test.beforeEach(async ({ page }) => { await page.addInitScript(() => { try { localStorage.setItem('skinfair_onboarded', '1') } catch {} }) })

test('Android app: scan QR, sign in, analyse, report, Find Care, offline check', async ({ page }) => {
  await page.addInitScript(FAKE_CAPACITOR)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))

  // 1. first start: the app connects to the clinic's online address by itself (sign-in screen); here we connect
  // to this test computer instead, by scanning the QR code shown on it (Connect screen)
  await page.goto(`${APP}/`)
  await expect(page).toHaveURL(/\/login$/)
  // "Scan / change" on the sign-in screen opens the Connect screen with its choices
  await page.getByRole('link', { name: /scan \/ change/i }).click()
  await page.getByRole('button', { name: /scan the qr code/i }).click()
  await page.waitForURL(/\/login$/, { timeout: 30000 })
  expect(await page.evaluate(() => localStorage.getItem('CapacitorStorage.skinfair_server'))).toBe(SERVER)

  // 2. sign in: tokens, no cookies (the app runs on another address than the server)
  await page.locator('#email').fill('admin@skinfair.ai')
  await page.locator('#password').fill('Admin@123')
  await page.locator('button[type=submit]').click()
  await page.waitForURL(`${APP}/`)
  expect(await page.evaluate(() => localStorage.getItem('CapacitorStorage.skinfair_refresh'))).toBeTruthy()
  expect((await page.context().cookies(SERVER)).find((c) => c.name === 'sf_access')).toBeUndefined()
  // live updates connect with the app's token (phone title bar shows "Live"), and the tab bar is there
  await expect(page.locator('[title="Live"]').first()).toBeVisible({ timeout: 15000 })
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible()

  // 3. analysis with a photo, then its report and Back
  await page.goto(`${APP}/predict`)
  await page.locator('input[type=file]').first().setInputFiles(SAMPLE)
  const analyse = page.getByRole('button', { name: /analy[sz]e/i }).last()
  if (await analyse.isVisible().catch(() => false)) await analyse.click()
  await expect(page.getByRole('heading', { level: 2, name: /nev|melanoma|carcinoma|keratos|dermatofibroma|vascular/i })).toBeVisible({ timeout: 120000 })
  // saved pictures come from the server, not the app (history thumbnails)
  await page.goto(`${APP}/history`)
  const uploaded = page.locator('img[src*="/static/uploads/"]').first()
  await expect(uploaded).toBeVisible({ timeout: 20000 })
  expect(await uploaded.getAttribute('src')).toContain(SERVER)
  expect(await uploaded.evaluate((i) => i.complete && i.naturalWidth > 0)).toBe(true)
  await page.goto(`${APP}/`)
  await page.getByRole('button', { name: /generate report/i }).click()
  await page.waitForURL(/\/report\//)
  await page.getByRole('button', { name: /^back$/i }).click()
  await page.waitForURL((u) => !u.pathname.startsWith('/report'))

  // 4. Find Care uses the phone's GPS
  await page.goto(`${APP}/care`)
  await expect(page.getByText(/accuracy ±|live location|Mumbai/i).first()).toBeVisible({ timeout: 60000 })

  // 5. Settings → Phone shows the server
  await page.goto(`${APP}/settings?tab=phone`)
  await expect(page.getByText(SERVER)).toBeVisible()

  // 6. offline quick check runs on the device
  await page.goto(`${APP}/quick-check`)
  await page.locator('input[type=file]:not([capture])').setInputFiles(SAMPLE)
  await expect(page.getByText(/the model suggests/i)).toBeVisible({ timeout: 90000 })
  await expect(page.getByText(/offline quick check/i).first()).toBeVisible()

  // 7. the computer restarted at another address: the app opens signed in (no login, no new QR code) and finds
  //    the server again from the addresses it remembered
  await page.evaluate(() => localStorage.setItem('CapacitorStorage.skinfair_server', 'http://127.0.0.1:9'))
  await page.goto(`${APP}/`)
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible({ timeout: 15000 })
  await expect.poll(() => page.evaluate(() => localStorage.getItem('CapacitorStorage.skinfair_server')), { timeout: 30000 }).toBe(SERVER)
  await expect(page).not.toHaveURL(/\/(login|connect)$/)
  await expect(page.locator('[title="Live"]').first()).toBeVisible({ timeout: 20000 })

  expect(errors).toEqual([])
})
