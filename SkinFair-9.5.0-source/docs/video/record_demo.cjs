// Records the SkinFair demo video from the running app (scripted, with on-screen captions).
//   node docs/video/record_demo.cjs <server-url> <out-dir>
// Produces <out-dir>/desktop.webm and <out-dir>/phone.webm; docs/video/make_video.sh joins them into an MP4.
// Needs a server with the admin account admin@skinfair.ai (demo data only; never record real patients).
const { chromium } = require('playwright')
const path = require('path')

const B = process.argv[2] || 'http://localhost:8821'
const OUT = process.argv[3] || '.'
const A = path.resolve(__dirname, '..', '..', 'backend', 'tests', 'assets')
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

async function caption(p, text, ms = 3500) {
  await p.evaluate((t) => {
    let el = document.getElementById('demo-caption')
    if (!el) {
      el = document.createElement('div')
      el.id = 'demo-caption'
      Object.assign(el.style, { position: 'fixed', left: '50%', bottom: '28px', transform: 'translateX(-50%)', zIndex: 2147483647,
        maxWidth: '86%', padding: '14px 26px', borderRadius: '18px', background: 'rgba(4,33,42,.88)', color: '#fff',
        font: '600 22px/1.35 system-ui, sans-serif', textAlign: 'center', boxShadow: '0 12px 40px rgba(0,0,0,.35)',
        transition: 'opacity .35s', pointerEvents: 'none' })
      document.body.appendChild(el)
    }
    el.style.opacity = '0'
    setTimeout(() => { el.textContent = t; el.style.opacity = '1' }, 180)
  }, text)
  await wait(ms)
}

async function signIn(p) {
  await p.addInitScript(() => { try { localStorage.setItem('skinfair_onboarded', '1') } catch { /* ignore */ } })
  await p.goto(`${B}/login`)
  await p.locator('#email').fill('admin@skinfair.ai')
  await p.locator('#password').fill('Admin@123')
  await p.locator('button[type=submit]').click()
  await p.waitForURL((u) => u.pathname === '/')
}

;(async () => {
  const br = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'] })
  // warm-up (not recorded): the first analyses load the models, so the video shows no "starting" screens or long waits
  {
    const wc = await br.newContext({ viewport: { width: 1280, height: 720 } })
    const w = await wc.newPage()
    await signIn(w)
    for (const f of ['mel_sample.jpg', 'clinical_sample.jpg']) {
      await w.goto(`${B}/predict`)
      await w.locator('input[type=file]').first().setInputFiles(path.join(A, f))
      await w.getByRole('button', { name: 'Analyze image', exact: true }).click()
      await w.waitForURL(/\/results$/, { timeout: 300000 })
    }
    await wc.close()
  }
  // ---------------------------------------------------------------- desktop
  const ctx = await br.newContext({ viewport: { width: 1280, height: 720 }, recordVideo: { dir: OUT, size: { width: 1280, height: 720 } } })
  const p = await ctx.newPage()
  await p.addInitScript(() => { try { localStorage.setItem('skinfair_onboarded', '1') } catch { /* ignore */ } })
  await p.goto(`${B}/login`)
  await caption(p, 'SkinFair: fair, explainable skin checks on your own computer and phone', 4000)
  await p.locator('#email').fill('admin@skinfair.ai')
  await p.locator('#password').fill('Admin@123')
  await p.locator('button[type=submit]').click()
  await p.waitForURL((u) => u.pathname === '/')
  await caption(p, 'The dashboard: analyses, reviews, messages and the 3D body map', 5000)

  // a mole (dermoscopy)
  await p.goto(`${B}/predict`)
  await caption(p, 'New analysis: a close-up of a mole', 2500)
  await p.locator('input[type=file]').first().setInputFiles(path.join(A, 'mel_sample.jpg'))
  await p.getByRole('button', { name: 'Analyze image', exact: true }).click()
  await p.waitForURL(/\/results$/, { timeout: 180000 })
  await caption(p, 'A plain answer first, with how sure the AI is as a range', 4500)
  await p.mouse.wheel(0, 650); await wait(600)
  await caption(p, 'Heat map: where the AI looked. Similar cases: labelled look-alikes', 4500)
  await p.mouse.wheel(0, 900); await wait(800)
  await caption(p, 'Six AI models together, checked for fairness across skin tones', 3500)

  // an everyday skin photo
  await p.goto(`${B}/predict`)
  await p.locator('input[type=file]').first().setInputFiles(path.join(A, 'clinical_sample.jpg'))
  await p.getByRole('button', { name: 'Analyze image', exact: true }).click()
  await p.waitForURL(/\/results$/, { timeout: 180000 })
  await caption(p, 'An everyday phone photo: 24 kinds of skin condition', 3500)
  await p.getByTestId('location-view').scrollIntoViewIfNeeded(); await wait(500)
  await caption(p, 'The pointer marks where the condition shows most clearly', 4000)
  await p.getByTestId('treatment-button').first().click()
  await p.getByTestId('treatment-panel').waitFor()
  await caption(p, 'Treatment: what helps first, medicines and when to see a doctor', 4500)
  await p.getByTestId('medicine').first().scrollIntoViewIfNeeded(); await wait(2500)
  await p.keyboard.press('Escape'); await wait(400)

  // admin
  await p.goto(`${B}/admin/home`); await wait(1500)
  await caption(p, 'Admin panel: everything that needs attention, at a glance', 4500)
  await p.goto(`${B}/messages`); await wait(1200)
  await caption(p, 'Real-time messages with the care team, online dots and red notification dots', 4500)
  await p.goto(`${B}/poster`); await wait(1500)
  await caption(p, 'Clinic poster: patients scan the QR code to get the app', 4000)
  await ctx.close()

  // ---------------------------------------------------------------- phone
  const pc = await br.newContext({ viewport: { width: 390, height: 780 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1,
    recordVideo: { dir: OUT, size: { width: 390, height: 780 } } })
  const ph = await pc.newPage()
  await signIn(ph)
  await caption(ph, 'The phone app', 3000)
  await ph.goto(`${B}/predict`)
  await ph.locator('input[type=file]').first().setInputFiles(path.join(A, 'clinical_sample.jpg'))
  await ph.getByRole('button', { name: 'Analyze image', exact: true }).click()
  await ph.waitForURL(/\/results$/, { timeout: 180000 })
  await caption(ph, 'Results on the phone, with the pointer', 3500)
  await ph.getByTestId('location-view').scrollIntoViewIfNeeded(); await wait(2500)
  await ph.goto(`${B}/quick-check`); await wait(800)
  await caption(ph, 'No connection? A quick check runs on the phone itself', 4000)
  await pc.close()
  const files = await Promise.all([p.video().path(), ph.video().path()])
  console.log(JSON.stringify(files))
  await br.close()
})().catch((e) => { console.error(e); process.exit(1) })
