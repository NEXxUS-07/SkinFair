// Admin console, profile picture, disease pictures, Find Care, live camera capture and password reset.
// Runs last (zz-) because it changes the admin password at the end.
import { expect, test } from '@playwright/test'
import fs from 'fs'
import path from 'path'
import { DATA_DIR } from '../playwright.config'

const ADMIN = 'admin@skinfair.ai'
const OLD = 'Admin@123'
const NEW = 'Reset-Pass-7319'
const PHOTO = path.resolve('..', 'backend', 'tests', 'assets', 'mel_sample.jpg')

function outbox(kind) {
  const f = path.join(DATA_DIR, 'outbox', 'index.json')
  const all = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : []
  return all.filter((m) => m.to === ADMIN && m.kind === kind)
}

async function signIn(page, password) {
  await page.goto('/login')
  await page.locator('#email').fill(ADMIN)
  await page.locator('#password').fill(password)
  await page.locator('button[type=submit]').click()
  await page.waitForURL((u) => u.pathname === '/')
}

test.beforeEach(async ({ page }) => { await page.addInitScript(() => { try { localStorage.setItem('skinfair_onboarded', '1') } catch {} }) })

test('admin pages, profile picture, pictures, Find Care, live capture, password reset', async ({ page, context }) => {
  test.setTimeout(420000)   // the longest flow: AI analysis, 3D map and e-mail in one test
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))

  // sign-in screen: light / dark switch
  await page.goto('/login')
  const html = page.locator('html')
  const wasDark = (await html.getAttribute('class') || '').includes('dark')
  await page.getByRole('button', { name: /switch to (dark|light) mode/i }).click()
  await expect.poll(async () => (await html.getAttribute('class') || '').includes('dark')).toBe(!wasDark)
  await page.getByRole('button', { name: /switch to (dark|light) mode/i }).click()

  await signIn(page, OLD)

  // profile picture (My profile page)
  await page.goto('/profile')
  await page.getByLabel('Upload a profile picture').setInputFiles(PHOTO)
  await expect(page.getByRole('button', { name: 'Remove picture' })).toBeVisible()

  // admin console: activity charts and CSV export, users, mail, alerts, backups
  // the admin panel opens on its overview (tiles for what needs attention) and sections can be searched
  await page.goto('/admin')
  await expect(page.getByTestId('admin-overview')).toBeVisible({ timeout: 20000 })
  await page.getByTestId('admin-find').fill('backup')
  await expect(page.getByRole('link', { name: 'Backups' })).toBeVisible()
  await page.getByTestId('admin-find').fill('')
  await page.goto('/admin/activity')
  await expect(page.getByText('Sign-ins and failed sign-ins per day')).toBeVisible()
  const [csv] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /csv/i }).first().click()])
  const body = fs.readFileSync(await csv.path(), 'utf8')
  expect(body.split('\n')[0]).toMatch(/time|event/i)
  expect(body).toContain(ADMIN)
  for (const tab of ['users', 'mail', 'alerts', 'backups']) {
    await page.goto(`/admin/${tab}`)
    await expect(page.locator('main')).toBeVisible()
    await expect(page.getByText(/something went wrong/i)).toHaveCount(0)
  }

  // disease pictures: search by name and the gallery on a condition page
  await page.goto('/library')
  await page.getByLabel('Disease name').fill('psoriasis')
  await page.getByRole('button', { name: 'Show pictures' }).click()
  await expect(page.locator('img[alt*="soriasis" i]').first()).toBeVisible({ timeout: 30000 })
  await page.goto('/library/psoriasis')
  await expect(page.locator('main img').first()).toBeVisible()

  // Find Care: set the location by clicking the map
  await page.goto('/care')
  await page.getByRole('button', { name: /set on map/i }).click()
  await expect(page.getByText('Click where you are on the map')).toBeVisible()
  const map = page.locator('.maplibregl-canvas').last()
  await page.waitForTimeout(800) // let the map settle after it appears
  const box = await map.boundingBox()
  await map.click({ position: { x: box.width / 2, y: box.height * 0.6 } })
  await expect(page.getByText('Location set on the map').first()).toBeVisible()

  // live camera (fake camera): capture picks the sharpest frame and opens the full analysis
  await context.grantPermissions(['camera'])
  await page.goto('/live')
  await page.getByRole('button', { name: 'Start camera' }).first().click()
  await expect(page.getByText('LIVE', { exact: true })).toBeVisible({ timeout: 20000 })
  await page.getByRole('button', { name: /capture & full analysis/i }).click()
  await page.waitForURL(/\/predict/)
  await expect(page.locator('h2').first()).toBeVisible({ timeout: 120000 })

  // password reset: forgot → e-mailed link → new password → sign in with it
  await context.clearCookies()
  const before = outbox('reset_password').length
  await page.goto('/forgot-password')
  await page.locator('#email').fill(ADMIN)
  await page.getByRole('button', { name: 'Send code' }).click()
  await expect(page.getByRole('heading', { name: 'Enter the code' })).toBeVisible()
  let mail
  for (let i = 0; i < 40 && !mail; i++) { mail = outbox('reset_password')[before]; if (!mail) await page.waitForTimeout(250) }
  expect(mail, 'reset e-mail in the outbox').toBeTruthy()
  const code = mail.subject.match(/(\d{6})/)[1]
  await page.locator('#code').fill(code)
  await page.locator('#password').fill(NEW)
  await page.locator('#confirm').fill(NEW)
  await page.getByRole('button', { name: 'Update password' }).click()
  await expect(page.getByRole('heading', { name: 'Password updated' })).toBeVisible()
  await context.clearCookies()
  await signIn(page, NEW)

  expect(errors, 'no uncaught page errors').toEqual([])
})
