// Sign up → verify e-mail → turn on sign-in codes by e-mail → sign out → sign in with the e-mailed code
// → run an analysis. E-mails are read from the server's local outbox (no SMTP in tests).
import { expect, test } from '@playwright/test'
import fs from 'fs'
import path from 'path'
import { DATA_DIR } from '../playwright.config'

const EMAIL = `e2e-${Date.now()}@example.org`
const PASSWORD = 'E2e-Secret-4821'
const SAMPLE = path.resolve('..', 'backend', 'tests', 'assets', 'mel_sample.jpg')

function outbox(kind) {
  const f = path.join(DATA_DIR, 'outbox', 'index.json')
  const all = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : []
  return all.filter((m) => m.to === EMAIL && m.kind === kind)
}
async function waitFor(kind, after = 0) {
  for (let i = 0; i < 40; i++) {
    const m = outbox(kind)
    if (m.length > after) return m[0]
    await new Promise((r) => setTimeout(r, 250))
  }
  throw new Error(`no ${kind} e-mail`)
}
const codeOf = (m) => m.subject.match(/(\d{6})/)[1]

test.beforeEach(async ({ page }) => { await page.addInitScript(() => { try { localStorage.setItem('skinfair_onboarded', '1') } catch {} }) })

test('sign up, e-mail code, sign in and analyse', async ({ page }) => {
  // 1. sign up
  await page.goto('/register')
  await page.locator('#name').fill('E2E Doctor')
  await page.locator('#email').fill(EMAIL)
  await page.locator('#password').fill(PASSWORD)
  await page.locator('#confirm').fill(PASSWORD)
  await page.locator('button[type=submit]').click()
  await expect(page.getByText(/check your inbox|verify/i).first()).toBeVisible()

  // 2. verify the address with the link from the e-mail
  const verify = await waitFor('verify_email')
  await page.goto(new URL(verify.link).pathname + new URL(verify.link).search)
  await expect(page).toHaveURL(/\/$|\/predict|\/verify-email/)
  await page.waitForURL((u) => !u.pathname.startsWith('/verify-email'), { timeout: 15000 }).catch(() => {})
  if (new URL(page.url()).pathname.startsWith('/verify-email')) {
    const cont = page.getByRole('link', { name: /continue|dashboard|open/i })
    if (await cont.count()) await cont.first().click()
  }

  // 3. turn on sign-in codes by e-mail
  await page.goto('/settings?tab=security')
  await page.getByRole('button', { name: /turn on e-mail codes/i }).click()
  await page.locator('#ecpw').fill(PASSWORD)
  await page.getByRole('button', { name: /send me a code/i }).click()
  const setupCode = codeOf(await waitFor('login_code'))
  await page.getByLabel('6-digit code from the e-mail').fill(setupCode)
  await page.getByRole('button', { name: /verify and turn on/i }).click()
  await expect(page.getByText(/recovery codes/i).first()).toBeVisible()

  // 4. sign out, sign in again: the code step appears and a new code is e-mailed
  await page.context().clearCookies()
  const before = outbox('login_code').length
  await page.goto('/login')
  await page.locator('#email').fill(EMAIL)
  await page.locator('#password').fill(PASSWORD)
  await page.locator('button[type=submit]').click()
  await expect(page.getByText(/we sent a 6-digit code/i)).toBeVisible()
  const loginMail = await waitFor('login_code', before)
  await page.locator('#otp').fill(codeOf(loginMail))
  await page.getByRole('button', { name: /verify and sign in/i }).click()
  await page.waitForURL((u) => u.pathname === '/')

  // 5. run an analysis
  await page.goto('/predict')
  await page.locator('input[type=file]').first().setInputFiles(SAMPLE)
  const analyse = page.getByRole('button', { name: /analy[sz]e/i }).last()
  if (await analyse.isVisible().catch(() => false)) await analyse.click()
  // the result card names one of the seven HAM10000 classes
  await expect(page.getByRole('heading', { level: 2, name: /nev|melanoma|carcinoma|keratos|dermatofibroma|vascular/i }))
    .toBeVisible({ timeout: 120000 })
  await expect(page.getByRole('button', { name: /read result aloud/i })).toBeVisible()

  // 6. Generate Report, then Back returns to the app (it must never close the window)
  await page.getByRole('button', { name: /generate report/i }).click()
  await page.waitForURL(/\/report\//)
  await page.locator('article').first().waitFor()   // the report page itself, not the screen still fading out
  await page.getByRole('button', { name: 'Back', exact: true }).click()
  await page.waitForURL((u) => !u.pathname.startsWith('/report'))
  expect(page.isClosed()).toBe(false)
  await expect(page.getByRole('button', { name: /generate report/i })).toBeVisible({ timeout: 15000 })
})
