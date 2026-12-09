// Tests for the one-click update from a downloaded file (src/update-file.js): parts found and joined in order,
// SHA256SUMS checked, a damaged or missing part refused, AppImage recognised, menu entries pointed at the new file.
const assert = require('assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const crypto = require('crypto')
const uf = require('./src/update-file')

;(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-upd-'))
  const name = 'SkinFair-AI-7.2.0-linux-x86_64.AppImage'
  const body = Buffer.concat([Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1, 0, 0x41, 0x49, 0x02]), crypto.randomBytes(300000)])
  const parts = [body.subarray(0, 120000), body.subarray(120000, 240000), body.subarray(240000)]
  const sums = []
  parts.forEach((p, i) => {
    const f = path.join(dir, `${name}.part${i}`)
    fs.writeFileSync(f, p)
    sums.push(`${crypto.createHash('sha256').update(p).digest('hex')}  ${name}.part${i}`)
  })
  fs.writeFileSync(path.join(dir, 'SHA256SUMS'), sums.join('\n') + '\n')

  // picking any part finds all of them, in order
  const got = uf.collect(path.join(dir, `${name}.part1`))
  assert.strictEqual(got.name, name)
  assert.deepStrictEqual(got.files.map((f) => path.basename(f)), [0, 1, 2].map((i) => `${name}.part${i}`))
  assert.strictEqual(await uf.verify(got.files, dir), 'checked')
  const dest = path.join(dir, 'installed', name)
  fs.mkdirSync(path.dirname(dest))
  await uf.join(got.files, dest)
  assert.ok(fs.readFileSync(dest).equals(body), 'joined file equals the original')
  assert.ok(uf.isAppImage(dest))
  assert.ok(!fs.existsSync(`${dest}.partial`))

  // versions
  assert.deepStrictEqual(uf.versionOf(name), [7, 2, 0])
  assert.ok(uf.newer([7, 2, 0], [7, 1, 2]) && !uf.newer([7, 1, 2], [7, 1, 2]) && uf.newer([7, 10, 0], [7, 9, 9]))

  // a damaged part is refused
  const bad = path.join(dir, `${name}.part2`)
  const orig = fs.readFileSync(bad)
  fs.writeFileSync(bad, Buffer.concat([orig.subarray(0, 100), Buffer.from('x')]))
  await assert.rejects(uf.verify(got.files, dir), /damaged or incomplete/)
  fs.writeFileSync(bad, orig)

  // a missing part is refused, by name
  fs.renameSync(path.join(dir, `${name}.part1`), path.join(dir, 'away'))
  assert.throws(() => uf.collect(path.join(dir, `${name}.part0`)), /Part missing: .*part1/)
  fs.renameSync(path.join(dir, 'away'), path.join(dir, `${name}.part1`))

  // not an AppImage
  const txt = path.join(dir, 'notes.txt')
  fs.writeFileSync(txt, 'hello world')
  assert.ok(!uf.isAppImage(txt) && !uf.isExe(txt))

  // menu entry pointed at the new file; other entries untouched
  const apps = path.join(dir, 'applications')
  fs.mkdirSync(apps)
  const old = '/home/me/Applications/SkinFair-AI-7.1.2-linux-x86_64.AppImage'
  fs.writeFileSync(path.join(apps, 'skinfair-ai.desktop'), `[Desktop Entry]\nName=SkinFair\nExec=${old} --no-sandbox %U\n`)
  fs.writeFileSync(path.join(apps, 'other.desktop'), '[Desktop Entry]\nName=Other\nExec=/usr/bin/other\n')
  const newPath = '/home/me/Applications/SkinFair-8.0.0-linux-x86_64.AppImage'   // the renamed app
  const changed = uf.repoint(old, newPath, [apps, path.join(dir, 'nope')])
  assert.deepStrictEqual(changed.map((f) => path.basename(f)), ['skinfair-ai.desktop'])
  assert.match(fs.readFileSync(path.join(apps, 'skinfair-ai.desktop'), 'utf8'), /Exec=\/home\/me\/Applications\/SkinFair-8\.0\.0-linux-x86_64\.AppImage --no-sandbox/)
  assert.match(fs.readFileSync(path.join(apps, 'other.desktop'), 'utf8'), /\/usr\/bin\/other/)

  fs.rmSync(dir, { recursive: true, force: true })
  console.log('update-file tests passed')
})().catch((e) => { console.error(e); process.exit(1) })
