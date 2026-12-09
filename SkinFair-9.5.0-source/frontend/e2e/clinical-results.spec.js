// An everyday skin photo: the result opens on the Results page without errors, shows where the condition is,
// and "Analyze as dermoscopic" re-runs the 7-type lesion model on the same photo.
import { expect, test } from '@playwright/test'
import path from 'path'

const PHOTO = path.resolve('..', 'backend', 'tests', 'assets', 'clinical_sample.jpg')
const HEALTHY = path.resolve('..', 'backend', 'tests', 'assets', 'healthy_sample.jpg')

test.beforeEach(async ({ page }) => { await page.addInitScript(() => { try { localStorage.setItem('skinfair_onboarded', '1') } catch {} }) })

test('clinical photo: Results page, pointer, analyse as dermoscopic, back to a new analysis', async ({ page }) => {
  test.setTimeout(300000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto('/login')
  await page.locator('#email').fill('admin@skinfair.ai')
  await page.locator('#password').fill('Admin@123')
  await page.locator('button[type=submit]').click()
  await page.waitForURL((u) => u.pathname === '/')

  await page.goto('/predict')
  await page.locator('input[type=file]').first().setInputFiles(PHOTO)
  await page.getByRole('button', { name: 'Analyze image', exact: true }).click()
  await page.waitForURL(/\/results$/, { timeout: 120000 })
  await expect(page.getByTestId('results-page')).toBeVisible()
  await expect(page.getByText(/something went wrong/i)).toHaveCount(0)
  await expect(page.getByRole('button', { name: /analy[sz]e as dermoscopic/i })).toBeVisible({ timeout: 60000 })
  // every photo on the Results page really loads (the photo used to be freed when New Analysis closed)
  const photosLoaded = async () => {
    await page.waitForTimeout(800)
    const imgs = page.getByTestId('results-page').locator('img')
    const n = await imgs.count()
    expect(n).toBeGreaterThan(0)
    for (let i = 0; i < n; i++) {
      const img = imgs.nth(i)
      if (!(await img.isVisible())) continue
      await expect.poll(() => img.evaluate((el) => el.complete && el.naturalWidth > 0), { timeout: 15000 }).toBe(true)
    }
  }
  await photosLoaded()
  // the phone often restarts the app's page while the camera is open: the result and its pointer come back
  await expect(page.getByTestId('location-view')).toBeVisible()
  await page.reload()
  await expect(page.getByTestId('results-page')).toBeVisible()
  await expect(page.getByTestId('location-view')).toBeVisible({ timeout: 20000 })
  await photosLoaded()
  // similar cases: three labelled look-alike pictures that load; ranges next to the conditions ("12–17%")
  await expect(page.getByTestId('similar-cases').locator('img')).toHaveCount(3)
  await expect.poll(() => page.getByTestId('similar-cases').locator('img').evaluateAll((l) => l.every((i) => i.complete && i.naturalWidth > 0)), { timeout: 15000 }).toBe(true)
  await expect(page.getByText(/^\d+–\d+%$/).first()).toBeVisible()
  // treatment: what helps, medicines (with their form) and when to see a doctor
  await page.getByTestId('treatment-button').first().click()
  await expect(page.getByTestId('treatment-panel')).toBeVisible({ timeout: 15000 })
  expect(await page.getByTestId('medicine').count()).toBeGreaterThan(0)
  await page.keyboard.press('Escape')
  await page.getByRole('dialog').getByRole('button', { name: /close/i }).click().catch(() => {})

  // the dermoscopic override must work (it crashed before)
  await page.getByRole('button', { name: /analy[sz]e as dermoscopic/i }).click()
  await expect(page.getByRole('heading', { level: 2, name: /nev|melanoma|carcinoma|keratos|dermatofibroma|vascular|uncertain AI result/i }))
    .toBeVisible({ timeout: 120000 })
  await expect(page.getByText(/something went wrong/i)).toHaveCount(0)
  await expect(page.getByTestId('likely-range')).toHaveText(/^Model score: \d+(?:–\d+)?%$/)
  await photosLoaded()

  // Results stays in the menu; a new analysis starts clean
  await page.getByRole('link', { name: 'New Analysis', exact: true }).first().click()
  await expect(page.getByRole('button', { name: 'Analyze image', exact: true })).toBeVisible()
  await page.getByRole('link', { name: 'Results', exact: true }).first().click()
  await page.waitForURL(/\/results$/)
  await expect(page.getByTestId('results-page')).toBeVisible({ timeout: 15000 })
  await photosLoaded()
  await expect(page.getByText(/something went wrong/i)).toHaveCount(0)

  // healthy skin (the case that crashed on the phone)
  await page.getByRole('link', { name: 'New Analysis', exact: true }).first().click()
  await page.locator('input[type=file]').first().setInputFiles(HEALTHY)
  await page.getByRole('button', { name: 'Analyze image', exact: true }).click()
  await page.waitForURL(/\/results$/, { timeout: 120000 })
  await expect(page.getByTestId('results-page')).toBeVisible()
  await page.waitForTimeout(1500)
  await expect(page.getByText(/something went wrong/i)).toHaveCount(0)
  expect(errors).toEqual([])
})
