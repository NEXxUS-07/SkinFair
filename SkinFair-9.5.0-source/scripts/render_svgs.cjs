// Render SVG/HTML jobs to PNG with the pre-installed Chromium. jobs.json: [{html, w, h, out}]
const { chromium } = require('playwright')
const jobs = require(process.argv[2])
;(async () => {
  const b = await chromium.launch()
  const p = await b.newPage()
  for (const j of jobs) {
    await p.setViewportSize({ width: j.w, height: j.h })
    await p.setContent(`<!doctype html><html><head><style>html,body{margin:0;background:transparent;overflow:hidden}</style></head><body>${j.html}</body></html>`)
    await p.waitForTimeout(30)
    await p.screenshot({ path: j.out, omitBackground: true, clip: { x: 0, y: 0, width: j.w, height: j.h } })
  }
  await b.close()
})()
