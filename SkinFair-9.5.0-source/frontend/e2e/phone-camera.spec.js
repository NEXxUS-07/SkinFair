// "Connect my phone" (Phone Camera): the computer asks, the phone (same account, behind a link that holds back the
// live stream) is asked to open its camera, the computer sees the camera live, captures, and gets the result.
import { expect, test } from '@playwright/test'
import http from 'http'
import { PORT } from '../playwright.config.js'

function bufferingRelay() {
  const server = http.createServer((req, res) => {
    const up = http.request({ host: '127.0.0.1', port: PORT, method: req.method, path: req.url, headers: req.headers }, (r) => {
      if (String(r.headers['content-type']).includes('event-stream')) {
        const chunks = []
        r.on('data', (c) => chunks.push(c))
        r.on('end', () => { res.writeHead(r.statusCode, r.headers); res.end(Buffer.concat(chunks)) })
        res.on('close', () => r.destroy())
      } else { res.writeHead(r.statusCode, r.headers); r.pipe(res) }
    })
    up.on('error', () => { try { res.writeHead(502); res.end() } catch { /* closed */ } })
    req.pipe(up)
  })
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)))
}

async function signIn(page, base) {
  await page.addInitScript(() => { try { localStorage.setItem('skinfair_onboarded', '1') } catch { /* ignore */ } })
  await page.goto(`${base}/login`)
  await page.locator('#email').fill('admin@skinfair.ai')
  await page.locator('#password').fill('Admin@123')
  await page.locator('button[type=submit]').click()
  await page.waitForURL((u) => u.pathname === '/')
}

test('connect my phone: prompt on the phone, live camera on the computer, capture and result', async ({ browser }) => {
  test.setTimeout(240000)
  const errors = []
  const relay = await bufferingRelay()
  const far = `http://localhost:${relay.address().port}`
  try {
    const pc = await (await browser.newContext()).newPage()
    pc.on('pageerror', (e) => errors.push(e.message))
    await signIn(pc, `http://localhost:${PORT}`)
    const phone = await (await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, permissions: ['camera'] })).newPage()
    phone.on('pageerror', (e) => errors.push(e.message))
    await signIn(phone, far)
    await expect(phone.locator('.animate-pulse.bg-emerald-500')).toBeVisible({ timeout: 40000 })   // the phone app is live

    await pc.goto('/phone-camera')
    await pc.getByRole('button', { name: 'Connect my phone' }).click()
    await expect(phone.getByRole('dialog', { name: 'Use this phone as the camera' })).toBeVisible({ timeout: 30000 })
    await phone.getByRole('button', { name: 'Open camera' }).click()
    await phone.waitForURL(/\/cam\//)
    await expect(pc.getByText('Phone connected').first()).toBeVisible({ timeout: 20000 })
    await expect(pc.getByRole('button', { name: /capture & analyse/i })).toBeEnabled({ timeout: 20000 })
    await pc.getByRole('button', { name: /capture & analyse/i }).click()
    // the result of the phone's photo arrives on the computer (a lesion result or a screening result)
    // (the test camera films a QR code, so "not a skin photo" is the right answer here)
    await expect(pc.locator("p", { hasText: /^Not a skin photo|^\d+(\.\d)?%/ }).filter({ visible: true }).first()).toBeVisible({ timeout: 120000 })
    await expect(pc.getByText(/Phone is taking the photo/)).toHaveCount(0, { timeout: 120000 })
    expect(errors).toEqual([])
  } finally {
    relay.close()
  }
})
