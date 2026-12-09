// Patient asks for a check-up from a result, the doctor books it, both chat with a photo; referral letter and
// tap-the-body site picker. Accounts are made by the super admin through the API.
import { expect, test } from '@playwright/test'
import path from 'path'

const PHOTO = path.resolve('..', 'backend', 'tests', 'assets', 'mel_sample.jpg')
const PW = 'Care-Team-Pass-2026'

async function signIn(page, email, password) {
  await page.addInitScript(() => { try { localStorage.setItem('skinfair_onboarded', '1') } catch {} })
  await page.goto('/login')
  await page.locator('#email').fill(email)
  await page.locator('#password').fill(password)
  await page.locator('button[type=submit]').click()
  await page.waitForURL((u) => u.pathname === '/')
}
const csrf = async (page) => (await page.context().cookies()).find((c) => c.name === 'sf_csrf')?.value || ''

test('appointments, case chat with a photo, referral letter, body picker', async ({ browser }) => {
  const errors = []
  const admin = await (await browser.newContext()).newPage()
  await signIn(admin, 'admin@skinfair.ai', 'Admin@123')
  for (const [email, name, role] of [['e2e.doc@example.org', 'Dr Eve Doc', 'clinician'], ['e2e.pat@example.org', 'Pat Patient', 'patient']]) {
    const r = await admin.request.post('/api/admin/users', { data: { email, full_name: name, role, password: PW }, headers: { 'X-CSRF-Token': await csrf(admin) } })
    expect(r.status(), await r.text()).toBe(201)
  }

  const pat = await (await browser.newContext()).newPage()
  pat.on('pageerror', (e) => errors.push(e.message))
  await signIn(pat, 'e2e.pat@example.org', PW)
  // tap the body to set the site, then analyse
  await pat.goto('/predict')
  await pat.locator('input[type=file]').first().setInputFiles(PHOTO)
  await pat.getByText('Patient details').click()
  await pat.getByRole('button', { name: /^arm/ }).first().click()
  await expect(pat.getByLabel('Body site (list)')).toHaveValue('upper extremity')
  await pat.getByRole('button', { name: /analy[sz]e image/i }).click()
  await expect(pat.locator('h2').first()).toBeVisible({ timeout: 120000 })
  const list = await pat.request.get('/api/history', { params: { page_size: 1 } })
  const pid = (await list.json()).items[0].id

  // ask for a check-up from the report
  await pat.goto(`/report/${pid}`)
  await pat.getByRole('button', { name: 'Ask for a check-up' }).click()
  await pat.getByLabel('What worries you? (optional)').fill('It itches at night')
  await pat.getByRole('button', { name: 'Send request' }).click()
  await expect(pat.getByText('Request sent')).toBeVisible()

  // the doctor books it
  const doc = await (await browser.newContext()).newPage()
  doc.on('pageerror', (e) => errors.push(e.message))
  await signIn(doc, 'e2e.doc@example.org', PW)
  await doc.goto('/appointments')
  await expect(doc.getByText('It itches at night')).toBeVisible()
  await doc.getByRole('button', { name: 'Book' }).click()
  await doc.getByPlaceholder('Clinic, room').fill('Room 2')
  await doc.getByRole('dialog').getByRole('button', { name: 'Book' }).click()
  await expect(pat.getByText('Check-up booked').first()).toBeVisible({ timeout: 15000 })   // live, on the patient's screen

  // chat with a photo; the doctor's reply arrives live
  await pat.getByRole('textbox', { name: 'Message' }).fill('Photo from this morning')
  await pat.locator('input[aria-label="Add a photo to the message"]').setInputFiles(PHOTO)
  await pat.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(pat.locator('img[alt="Photo in the chat"]')).toBeVisible()
  await doc.goto(`/report/${pid}?chat=1`)
  await expect(doc.locator('img[alt="Photo in the chat"]')).toBeVisible()
  await doc.getByRole('textbox', { name: 'Message' }).fill('Thanks, see you on Thursday')
  await doc.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(pat.getByText('Thanks, see you on Thursday')).toBeVisible({ timeout: 15000 })

  // referral letter
  await doc.getByRole('button', { name: 'Referral letter' }).click()
  await expect(doc.getByText('Referral to dermatology')).toBeVisible()
  await expect(doc.locator('textarea').first()).toHaveValue(/Please assess a skin lesion on the upper extremity/)

  expect(errors, 'no uncaught page errors').toEqual([])
})
