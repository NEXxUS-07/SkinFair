// A new phone waits for the clinic: it shows a pairing code, the admin types it, the phone carries on by itself.
import { expect, test } from '@playwright/test'
import { APP_PORT, PORT } from '../playwright.config'

const SERVER = `http://localhost:${PORT}`
const APP = `http://localhost:${APP_PORT}`
const FAKE_CAPACITOR = () => { window.CapacitorCustomPlatform = { name: 'android-sim', plugins: {} } }

test.use({ viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true,
  userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36' })

test('new phone: waiting screen with pairing code, admin pairs it, the app opens', async ({ page, playwright }) => {
  const admin = await playwright.request.newContext({ baseURL: SERVER })
  expect((await admin.post('/api/auth/login', { data: { email: 'admin@skinfair.ai', password: 'Admin@123' } })).ok()).toBeTruthy()
  const csrf = (await admin.storageState()).cookies.find((c) => c.name === 'sf_csrf')?.value
  const H = { 'X-CSRF-Token': decodeURIComponent(csrf) }
  await admin.put('/api/admin/phones/settings', { data: { enabled: true }, headers: H })
  const made = await admin.post('/api/admin/users', { data: { email: 'pair.e2e@example.org', full_name: 'Pia Pairing', role: 'patient', password: 'Pairing#Phone2026' }, headers: H })
  expect(made.status()).toBe(201)

  await page.addInitScript(FAKE_CAPACITOR)
  await page.addInitScript(() => { try { localStorage.setItem('skinfair_onboarded', '1') } catch {} })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(`${APP}/`)
  // the app starts on the clinic's online address; "Scan / change" lets us type this test computer's address
  await page.getByRole('link', { name: /scan \/ change/i }).click()
  await page.locator('#server').fill(SERVER.replace('http://', ''))
  await page.getByRole('button', { name: /^connect$/i }).click()
  await page.waitForURL(/\/login$/, { timeout: 30000 })
  await page.locator('#email').fill('pair.e2e@example.org')
  await page.locator('#password').fill('Pairing#Phone2026')
  await page.locator('button[type=submit]').click()

  await expect(page.getByRole('heading', { name: 'Waiting for your clinic' })).toBeVisible({ timeout: 20000 })
  const label = await page.locator('[aria-label^="Pairing code"]').getAttribute('aria-label')
  const code = label.replace(/\D/g, '')
  expect(code).toHaveLength(6)
  const r = await admin.post('/api/admin/phones/pair', { data: { code }, headers: H })
  expect(r.ok()).toBeTruthy()
  await expect(page.getByRole('heading', { name: 'Waiting for your clinic' })).toBeHidden({ timeout: 20000 })
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible({ timeout: 20000 })
  await admin.put('/api/admin/phones/settings', { data: { enabled: false }, headers: H })
  expect(errors).toEqual([])
})
