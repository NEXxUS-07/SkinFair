// One-click update from a downloaded file (no update server, nothing on the internet): the user picks the new
// AppImage, one of its parts (.part0, .part1, ...) or the Windows installer. The parts are found next to it,
// checked against SHA256SUMS when it is there, joined into one file, checked to be an AppImage of this app and
// installed in place of the old one; the menu entries are pointed at the new file. main.js then restarts on it.
const crypto = require('crypto')
const fs = require('fs')
const path = require('path')

const PART = /^(.*)\.part(\d+)$/

/** Version in a file name like SkinFair-AI-7.2.0-linux-x86_64.AppImage (or "SkinFair Setup 7.2.0.exe"). */
function versionOf(name) {
  const m = String(name).match(/(\d+)\.(\d+)\.(\d+)/)
  return m ? m.slice(1, 4).map(Number) : null
}
function newer(a, b) {   // a > b
  if (!a || !b) return false
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i]
  return false
}

/** The files that make up the update the user picked: all parts in order, or the single file. */
function collect(picked) {
  const dir = path.dirname(picked)
  const base = path.basename(picked)
  const m = base.match(PART)
  if (!m) return { name: base, files: [picked], dir }
  const parts = fs.readdirSync(dir).map((f) => f.match(PART)).filter((x) => x && x[1] === m[1])
    .sort((a, b) => Number(a[2]) - Number(b[2]))
  const nums = parts.map((x) => Number(x[2]))
  const missing = []
  for (let i = 0; i <= Math.max(...nums); i++) if (!nums.includes(i)) missing.push(`${m[1]}.part${i}`)
  if (missing.length) throw new Error(`Part missing: ${missing.join(', ')}. Download it into the same folder and try again.`)
  return { name: m[1], files: parts.map((x) => path.join(dir, x[0])), dir }
}

function sha256(file) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256')
    fs.createReadStream(file).on('data', (d) => h.update(d)).on('error', reject).on('end', () => resolve(h.digest('hex')))
  })
}

/** Checks every file against SHA256SUMS in the same folder, if there is one. Returns 'checked' or 'no-sums'. */
async function verify(files, dir) {
  const sums = path.join(dir, 'SHA256SUMS')
  if (!fs.existsSync(sums)) return 'no-sums'
  const want = {}
  for (const line of fs.readFileSync(sums, 'utf8').split('\n')) {
    const m = line.trim().match(/^([0-9a-f]{64})\s+\*?(.+)$/i)
    if (m) want[path.basename(m[2].trim())] = m[1].toLowerCase()
  }
  for (const f of files) {
    const w = want[path.basename(f)]
    if (!w) continue   // not listed (an older SHA256SUMS): the AppImage check below still applies
    if ((await sha256(f)) !== w) throw new Error(`${path.basename(f)} is damaged or incomplete (checksum differs). Download it again.`)
  }
  return 'checked'
}

/** Joins the parts into dest (written to a temporary file first, so a failure never leaves half a file). */
async function join(files, dest) {
  const tmp = `${dest}.partial`
  await new Promise((resolve, reject) => {
    const out = fs.createWriteStream(tmp)
    out.on('error', reject)
    let i = 0
    const next = () => {
      if (i >= files.length) { out.end(resolve); return }
      const src = fs.createReadStream(files[i++])
      src.on('error', reject)
      src.on('end', next)
      src.pipe(out, { end: false })
    }
    next()
  })
  fs.renameSync(tmp, dest)
}

/** An AppImage (type 2): an ELF program with "AI" and 2 at byte 8. */
function isAppImage(file) {
  const fd = fs.openSync(file, 'r')
  try {
    const b = Buffer.alloc(11)
    fs.readSync(fd, b, 0, 11, 0)
    return b[0] === 0x7f && b.toString('latin1', 1, 4) === 'ELF' && b[8] === 0x41 && b[9] === 0x49 && b[10] === 0x02
  } finally { fs.closeSync(fd) }
}

/** A Windows program (installer): starts with "MZ". */
function isExe(file) {
  const fd = fs.openSync(file, 'r')
  try { const b = Buffer.alloc(2); fs.readSync(fd, b, 0, 2, 0); return b.toString('latin1') === 'MZ' } finally { fs.closeSync(fd) }
}

/** Points menu and autostart entries that start oldPath at newPath. Returns the files changed. */
function repoint(oldPath, newPath, dirs) {
  const changed = []
  for (const d of dirs) {
    let list = []
    try { list = fs.readdirSync(d).filter((f) => f.endsWith('.desktop')) } catch { continue }
    for (const f of list) {
      const p = path.join(d, f)
      let s
      try { s = fs.readFileSync(p, 'utf8') } catch { continue }
      if (!/skinfair/i.test(s)) continue
      const next = s.split(oldPath).join(newPath)
        .replace(/SkinFair(?:-AI)?-\d+\.\d+\.\d+-linux-x86_64\.AppImage/g, path.basename(newPath))
      if (next !== s) { fs.writeFileSync(p, next); changed.push(p) }
    }
  }
  return changed
}

/** 9.12: menu icons. A menu entry that a tool such as AppImageLauncher made keeps its own copy of the icon, so after
 *  an update the menu still shows the old one. For each SkinFair entry in `appsDir`, this writes the new icon over the
 *  icon file the entry uses: an absolute path, or a name looked up in `iconsDir` (every size and theme folder found).
 *  When a name is found nowhere it is added to hicolor in the standard sizes. `png(size)` gives the icon as PNG bytes.
 *  Returns the files written. */
function refreshMenuIcons(appsDir, iconsDir, png) {
  const written = []
  const sizeOf = (p) => { const m = /(\d+)x\1/.exec(p); return m ? Number(m[1]) : 256 }
  const write = (file) => { try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, png(sizeOf(file))); written.push(file) } catch { /* read-only, skip */ } }
  const walk = (d, name, out) => {
    let list = []
    try { list = fs.readdirSync(d, { withFileTypes: true }) } catch { return out }
    for (const e of list) {
      const p = path.join(d, e.name)
      if (e.isDirectory()) walk(p, name, out)
      else if (e.name === `${name}.png`) out.push(p)
    }
    return out
  }
  let entries = []
  try { entries = fs.readdirSync(appsDir).filter((f) => f.endsWith('.desktop')) } catch { return written }
  for (const f of entries) {
    let s
    try { s = fs.readFileSync(path.join(appsDir, f), 'utf8') } catch { continue }
    if (!/skinfair/i.test(s)) continue
    const m = /^Icon=(.+)$/m.exec(s)
    if (!m) continue
    const icon = m[1].trim()
    if (path.isAbsolute(icon)) { if (/\.png$/i.test(icon) && fs.existsSync(icon)) write(icon); continue }
    if (/[\\/]/.test(icon)) continue
    const found = walk(iconsDir, icon, [])
    if (found.length) found.forEach(write)
    else for (const n of [48, 64, 128, 256, 512]) write(path.join(iconsDir, 'hicolor', `${n}x${n}`, 'apps', `${icon}.png`))
  }
  return written
}

module.exports = { versionOf, newer, collect, verify, join, isAppImage, isExe, repoint, sha256, refreshMenuIcons }
