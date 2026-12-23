// 10.3: one-tap result card (1080 x 1350 PNG) for WhatsApp / any chat. Made on the device; nothing is uploaded.
import { CLASS_META, highRiskAlternatives } from './classes'
import { CONDITIONS, certaintyOf, skinLabel } from './conditions'
import { isNative } from './native'
import { parseTime } from './clock'

const RISK = { high: ['#DC2626', 'High risk · see a doctor soon'], medium: ['#D97706', 'Medium risk · get it checked'], low: ['#16A34A', 'Low risk · keep an eye on it'], unknown: ['#6366F1', 'Please show a doctor'] }

/** What the card says, from an analysis (spot or skin photo). Uses the same rules as the Results page: the
 *  safety net (a high-risk type at 20%+), the separate malignancy check and the "not sure" answer can only raise
 *  the risk shown, never lower it; anything unknown says "show a doctor". */
export function cardFacts(r) {
  if (!r) return null
  const bump = (risk) => (r.malignancy_risk?.flag ? 'high' : risk)
  if (r.analysis_type === 'clinical') {
    const top = r.skin_conditions?.[0]
    const u = CONDITIONS[top?.name]?.urgency
    return { title: top ? skinLabel(top.name) : 'Skin photo', pct: top?.probability, risk: bump(RISK[u] ? u : 'unknown'), kind: 'Skin photo check',
      at: r.created_at, unsure: certaintyOf(r.skin_conditions) === 'unsure' }
  }
  const m = CLASS_META[r.predicted_class] || {}
  const alt = highRiskAlternatives(r)
  const risk = alt.length ? 'high' : RISK[m.risk] ? m.risk : 'unknown'
  return { title: m.name || r.predicted_class, pct: r.confidence, risk: bump(risk), kind: 'Spot check', at: r.created_at,
    also: alt.length ? `Also possible: ${CLASS_META[alt[0][0]]?.name} (${Math.round(alt[0][1] * 100)}%)` : '',
    unsure: r.uncertainty?.status === 'uncertain' }
}

const loadImg = (src) => new Promise((ok) => { if (!src) return ok(null); if (src instanceof Blob) src = URL.createObjectURL(src); const i = new Image(); i.crossOrigin = 'anonymous'; i.onload = () => ok(i); i.onerror = () => ok(null); i.src = src })

function wrap(ctx, text, x, y, maxW, lh, maxLines = 3) {
  const words = String(text).split(' '); let line = ''; let n = 0
  for (const w of words) {
    const t = line ? `${line} ${w}` : w
    if (ctx.measureText(t).width > maxW && line) { ctx.fillText(line, x, y); y += lh; line = w; if (++n >= maxLines - 1) break } else line = t
  }
  if (line) ctx.fillText(line, x, y)
  return y + lh
}

export async function makeCard(r, photo) {
  const f = cardFacts(r)
  const W = 1080, H = 1350
  const c = document.createElement('canvas'); c.width = W; c.height = H
  const g = c.getContext('2d')
  const bg = g.createLinearGradient(0, 0, W, H); bg.addColorStop(0, '#0B1430'); bg.addColorStop(1, '#162A5C')
  g.fillStyle = bg; g.fillRect(0, 0, W, H)
  const font = (w, s) => `${w} ${s}px Outfit, Inter, system-ui, sans-serif`
  g.fillStyle = '#fff'; g.font = font(800, 46); g.fillText('SkinFair AI', 72, 110)
  g.fillStyle = 'rgba(255,255,255,.7)'; g.font = font(600, 30); g.fillText(f.kind, 72, 156)
  // photo
  const img = await loadImg(photo)
  const px = 72, py = 200, ps = W - 144, ph = 520
  g.save(); g.beginPath(); g.roundRect(px, py, ps, ph, 40); g.clip()
  if (img) { const s = Math.max(ps / img.width, ph / img.height); g.drawImage(img, px + (ps - img.width * s) / 2, py + (ph - img.height * s) / 2, img.width * s, img.height * s) } else { g.fillStyle = '#22325f'; g.fillRect(px, py, ps, ph) }
  g.restore()
  // result
  const [col, line] = f.risk === 'high' ? RISK.high : f.unsure ? ['#6366F1', 'Not sure · please show a doctor'] : RISK[f.risk] || RISK.unknown
  let y = 812
  g.fillStyle = '#fff'; g.font = font(800, 64); y = wrap(g, f.title, 72, y, W - 144, 72, 2)
  if (f.pct != null) { g.fillStyle = 'rgba(255,255,255,.8)'; g.font = font(700, 36); g.fillText(`${Math.round(f.pct * 100)}% match`, 72, y + 4); y += 60 }
  if (f.also) { g.fillStyle = '#FCA5A5'; g.font = font(700, 32); g.fillText(f.also, 72, y); y += 52 }
  g.fillStyle = col; g.beginPath(); g.roundRect(72, y, W - 144, 96, 48); g.fill()
  g.fillStyle = '#fff'; g.font = font(800, 38); g.textAlign = 'center'; g.fillText(line, W / 2, y + 62); g.textAlign = 'left'
  y += 150
  g.fillStyle = 'rgba(255,255,255,.75)'; g.font = font(500, 28)
  const when = f.at ? parseTime(f.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : new Date().toLocaleString()
  g.fillText(when, 72, y)
  g.font = font(500, 24); g.fillStyle = 'rgba(255,255,255,.6)'
  wrap(g, 'AI screening result, not a diagnosis. Please show this to a doctor.', 72, H - 70, W - 144, 32, 2)
  return new Promise((ok) => c.toBlob(ok, 'image/png'))
}

/** Make the card and open the share sheet (WhatsApp …). Returns 'shared' | 'saved' | 'cancelled'. */
export async function shareCard(r, photo) {
  const blob = await makeCard(r, photo)
  const name = `SkinFair-result-${Date.now()}.png`
  const text = 'My SkinFair skin check result (AI screening, not a diagnosis).'
  if (isNative) {
    const { Filesystem, Directory } = await import('@capacitor/filesystem')
    const data = await new Promise((ok) => { const fr = new FileReader(); fr.onload = () => ok(String(fr.result).split(',')[1]); fr.readAsDataURL(blob) })
    const { uri } = await Filesystem.writeFile({ path: name, data, directory: Directory.Cache })
    const { Share } = await import('@capacitor/share')
    try { await Share.share({ title: 'SkinFair result', text, files: [uri], dialogTitle: 'Share on WhatsApp or anywhere' }); return 'shared' } catch { return 'cancelled' }
  }
  const file = new File([blob], name, { type: 'image/png' })
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: 'SkinFair result', text }); return 'shared' } catch (e) { if (e?.name === 'AbortError') return 'cancelled' }
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 4000)
  return 'saved'
}
