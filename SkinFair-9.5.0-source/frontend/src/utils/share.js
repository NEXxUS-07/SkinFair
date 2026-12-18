import { CLASS_META, pct } from './classes'

/** Plain-text summary of a lesion or screening result (used for share, copy and voice). */
export function summaryText(r) {
  if (r.predicted_class) {
    const m = CLASS_META[r.predicted_class]
    return `SkinFair analysis: ${m.full} (${r.risk_level} risk), confidence ${pct(r.confidence)}. ${m.blurb} ` +
      (r.risk_level === 'high' ? 'Advice: see a dermatologist within 2 weeks.' : r.risk_level === 'medium' ? 'Advice: book a medical review.' : 'Advice: monitor for changes and re-check in 3 months.') +
      ' This is not a diagnosis.'
  }
  if (r.skin_conditions?.length) {
    const c = r.skin_conditions[0]
    const advice = r.malignancy_risk?.flag ? 'A separate cancer screening alert needs prompt dermatologist review.' : 'Please confirm with a clinician.'
    return `SkinFair skin screen. Closest match is ${c.name} with a model score of ${pct(c.probability)}. This is not a diagnosis. ${advice}`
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
