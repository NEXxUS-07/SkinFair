import { CLASS_META, highRiskAlternatives, pct } from './classes'
import { certaintyOf } from './conditions'

/** Plain-text summary of a lesion or screening result (used for share, copy and voice). */
export function summaryText(r) {
  if (r.predicted_class) {
    const m = CLASS_META[r.predicted_class]
    const highRisk = r.risk_level === 'high' || highRiskAlternatives(r).length > 0
    const unsure = r.uncertainty?.status === 'uncertain' || r.low_confidence
    const poorPhoto = Number.isFinite(r.quality_score) && r.quality_score < 0.75
    const status = unsure ? 'Uncertain AI result.' : 'AI dermoscopy result.'
    const advice = highRisk ? 'Please arrange a dermatology appointment soon.'
      : r.risk_level === 'medium' || unsure || poorPhoto ? 'Consider asking a dermatologist to review the spot.'
        : 'Seek advice if the spot is new, changing, bleeding, or worrying you.'
    return `${status} Top model match: ${m.full}. Model score: ${pct(r.confidence)}. ${advice} Research and education only.`
  }
  if (r.skin_conditions?.length) {
    const c = r.skin_conditions[0]
    const status = certaintyOf(r.skin_conditions) === 'unsure' ? 'Uncertain AI skin-photo result.' : 'AI skin-photo result.'
    const advice = r.malignancy_risk?.flag ? ' The separate malignancy check flagged this photo. Please arrange a dermatology appointment.' : ''
    return `${status} Top model match: ${c.name}. Model score: ${pct(c.probability)}.${advice} Research and education only.`
  }
  return 'SkinFair analysis result.'
}

export const reportUrl = (id) => `${window.location.origin}/report/${id}`
export const whatsappLink = (text) => `https://wa.me/?text=${encodeURIComponent(text)}`
export const emailLink = (subject, body) => `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`

/** Download an .ics calendar file with a follow-up reminder (works with Google, Apple and Outlook calendars). */
export function downloadReminder({ title, description, daysFromNow }) {
  const d = new Date(Date.now() + daysFromNow * 864e5)
  d.setHours(10, 0, 0, 0)
  const fmt = (x) => x.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
  const end = new Date(d.getTime() + 30 * 60000)
  const esc = (s) => s.replace(/[,;\\]/g, (c) => `\\${c}`).replace(/\n/g, '\\n')
  const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//SkinFair//EN', 'BEGIN:VEVENT',
    `UID:${Date.now()}@skinfair.ai`, `DTSTAMP:${fmt(new Date())}`, `DTSTART:${fmt(d)}`, `DTEND:${fmt(end)}`,
    `SUMMARY:${esc(title)}`, `DESCRIPTION:${esc(description)}`,
    'BEGIN:VALARM', 'TRIGGER:-P1D', 'ACTION:DISPLAY', `DESCRIPTION:${esc(title)}`, 'END:VALARM',
    'END:VEVENT', 'END:VCALENDAR'].join('\r\n')
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([ics], { type: 'text/calendar' })), download: 'skinfair-follow-up.ics' })
  a.click()
  URL.revokeObjectURL(a.href)
  return d
}

export const FOLLOW_UP_DAYS = { high: 14, medium: 42, low: 90 }
