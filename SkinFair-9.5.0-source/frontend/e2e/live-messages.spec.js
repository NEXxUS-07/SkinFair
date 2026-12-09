// Messages in real time between the admin and a patient whose link holds back the live stream (some internet relays
// deliver it in batches): the patient's app switches to the backup channel and both sides still see each message at
// once, the green "online" dot follows the patient, red dots mark the menu items with news, and the phone header
// shows the app name on the home page.
import { expect, test } from '@playwright/test'
import http from 'http'
import { PORT } from '../playwright.config.js'

const PW = 'Live-Chat-Pass-2026'
const csrf = async (page) => (await page.context().cookies()).find((c) => c.name === 'sf_csrf')?.value || ''

// a relay to the test server that holds event streams back until they end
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

async function signIn(page, base, email, password) {
  await page.addInitScript(() => { try { localStorage.setItem('skinfair_onboarded', '1') } catch { /* ignore */ } })
  await page.goto(`${base}/login`)
  await page.locator('#email').fill(email)
  await page.locator('#password').fill(password)
  await page.locator('button[type=submit]').click()
  await page.waitForURL((u) => u.pathname === '/')
}

test('real-time messages over a buffering link, online dot, red dots, app name on the phone', async ({ browser }) => {
  test.setTimeout(240000)
  const errors = []
  const relay = await bufferingRelay()
  const far = `http://localhost:${relay.address().port}`
  const near = `http://localhost:${PORT}`
  try {
    const admin = await (await browser.newContext()).newPage()
    admin.on('pageerror', (e) => errors.push(e.message))
    await signIn(admin, near, 'admin@skinfair.ai', 'Admin@123')
    const made = await admin.request.post('/api/admin/users', { data: { email: 'e2e.live@example.org', full_name: 'Liv Patient', role: 'patient', password: PW }, headers: { 'X-CSRF-Token': await csrf(admin) } })
    expect(made.status(), await made.text()).toBe(201)

    const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
    const pat = await phoneCtx.newPage()
    pat.on('pageerror', (e) => errors.push(e.message))
    await signIn(pat, far, 'e2e.live@example.org', PW)
    await expect(pat.locator('header').getByText('SkinFair', { exact: true })).toBeVisible()
    // the held-back stream never says hello: the app switches to the backup channel and shows live (green dot)
    await expect(pat.locator('.animate-pulse.bg-emerald-500')).toBeVisible({ timeout: 40000 })
    const pid = (await (await pat.request.get(`${far}/api/auth/me`)).json()).id

    await admin.goto(`/messages?u=${pid}`)
    await expect(admin.getByText(/Online now/)).toBeVisible({ timeout: 10000 })

    await pat.goto(`${far}/messages`)
    const pbox = pat.getByPlaceholder(/message/i)
    await pbox.fill('hello over a slow link')
    await pbox.press('Enter')
    await expect(admin.getByRole('region', { name: 'Conversation' }).getByText('hello over a slow link')).toBeVisible({ timeout: 5000 })        // no refresh
    const abox = admin.getByPlaceholder(/message/i)
    await abox.fill('reply in real time')
    await abox.press('Enter')
    await expect(pat.getByRole('region', { name: 'Conversation' }).getByText('reply in real time')).toBeVisible({ timeout: 5000 })

    // red dot on the admin's Messages menu item while elsewhere; it clears when Messages opens
    await admin.goto('/')
    await pbox.fill('are you there?')
    await pbox.press('Enter')
    await expect(admin.locator('aside a[href="/messages"] .bg-red-500').first()).toBeVisible({ timeout: 8000 })
    await admin.goto(`/messages?u=${pid}`)
    await expect(admin.getByTestId('dot-/messages')).toHaveCount(0)

    // the patient on the home screen: the reply marks Messages in the tab bar
    await pat.goto(`${far}/`)
    await expect(pat.locator('.animate-pulse.bg-emerald-500')).toBeVisible({ timeout: 40000 })
    await abox.fill('yes, here')
    await abox.press('Enter')
    await expect(pat.locator('nav[aria-label="Main"] a[href="/messages"] .bg-red-500')).toBeVisible({ timeout: 8000 })
    await pat.goto(`${far}/messages`)
    await expect(pat.locator('nav[aria-label="Main"] a[href="/messages"] .bg-red-500')).toHaveCount(0)

    // the patient closes the app: the admin sees "Offline" without reloading (over the backup channel a device
    // counts as gone after 45 s of silence, so a slow link does not show a connected person as offline)
    await phoneCtx.close()
    await expect(admin.getByText(/Offline/).first()).toBeVisible({ timeout: 70000 })
    expect(errors).toEqual([])
  } finally {
    relay.close()
  }
})
