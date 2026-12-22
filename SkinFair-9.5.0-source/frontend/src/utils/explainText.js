import { CLASS_META } from './classes'

/** 9.11 "Why the AI says this": short plain sentences built from the result, the outline (ABCD) and the reliability
 *  check. Only facts the app measured; no invented reasons. */
export function explainResult(r, abcd) {
  const out = []
  if (!r) return out
  const scores = Object.entries(r.all_class_scores || {}).sort((a, b) => b[1] - a[1])
  const [c1, p1] = scores[0] || [r.predicted_class, r.confidence]
  const name = (c) => CLASS_META[c]?.name?.toLowerCase() || c
  if (scores[1]) {
    const gap = Math.round((p1 - scores[1][1]) * 100)
    out.push(gap >= 40
      ? `The photo looks much more like ${name(c1)} (${Math.round(p1 * 100)}%) than anything else.`
      : `It looks most like ${name(c1)} (${Math.round(p1 * 100)}%), but ${name(scores[1][0])} (${Math.round(scores[1][1] * 100)}%) is close.`)
  }
  if (r.predicted_class === 'mel' && c1 !== 'mel') out.push('Melanoma is shown first on purpose: even a smaller chance of melanoma is treated as important.')
  if (abcd?.available !== false && abcd?.flags) {
    const f = abcd.flags
    out.push(f.A ? 'The shape is uneven from side to side (A: asymmetry), which doctors look at closely.' : 'The shape is fairly even (A: symmetric), which is reassuring.')
    out.push(f.B ? 'The edge is irregular or notched (B: border).' : 'The edge is smooth and regular (B: border).')
    const n = abcd.colour?.count
    const sus = abcd.colour?.suspicious || []
    if (n) out.push(sus.length ? `It has ${n} colours, including ${sus.join(' and ')}, which can be a warning sign (C: colour).` : `It has ${n === 1 ? 'one colour' : `${n} colours`} (C: colour)${n >= 3 ? ', more than most harmless moles' : ''}.`)
    if (abcd.diameter?.mm) out.push(`It is about ${abcd.diameter.mm} mm across (D: ${abcd.diameter.mm > 6 ? 'larger than 6 mm, worth checking' : 'under 6 mm'}).`)
  }
  if (r.gradcam_image_url) out.push('The heat map shows the part of the photo the AI paid most attention to.')
  const u = r.uncertainty
  if (u?.status === 'uncertain') out.push(`The AI is not sure: ${(u.reasons || []).map((x) => x.message.replace(/\.$/, '').toLowerCase()).join('; ')}.`)
  if (r.skin_type >= 5) out.push('Darker skin: the AI was trained and tested with few photos of darker skin, so treat this result with extra care and see a doctor if you are worried.')
  if (r.change_check?.verdict === 'changed') out.push(`It has changed since the last photo (${r.change_check.findings.join(', ').toLowerCase()}).`)
  return out
}
