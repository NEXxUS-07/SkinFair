// Parser for the common subset of OpenStreetMap `opening_hours` syntax, e.g.
//   "24/7" · "Mo-Fr 09:00-18:00; Sa 10:00-14:00; Su off" · "09:00-21:00" · "Mo,We 10:00-13:00,17:00-20:00"
// Returns null for anything it can't understand, so the UI can fall back to the raw string.
export const DAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su']
export const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']

const toMin = (t) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(t.trim())
  return m ? +m[1] * 60 + +m[2] : null
}

function parseDays(spec) {
  const out = new Set()
  for (const part of spec.split(',')) {
    const [a, b] = part.split('-').map((x) => DAYS.indexOf(x.trim()))
    if (a < 0 || (b !== undefined && b < 0)) return null
    if (b === undefined) out.add(a)
    else for (let i = a; ; i = (i + 1) % 7) { out.add(i); if (i === b) break }
  }
  return out
}

export function parseOpeningHours(raw) {
  if (!raw) return null
  const s = raw.trim()
  if (/^24\/7$/.test(s) || /^Mo-Su 00:00-24:00$/.test(s)) return { always: true }
  const week = Array.from({ length: 7 }, () => [])
  for (let rule of s.split(';')) {
    rule = rule.trim()
    if (!rule || /^PH\b/.test(rule) || /^SH\b/.test(rule)) continue
    if (rule === '24/7') { week.forEach((d) => d.splice(0, d.length, [0, 1440])); continue }
    const m = /^((?:Mo|Tu|We|Th|Fr|Sa|Su)(?:\s*[-,]\s*(?:Mo|Tu|We|Th|Fr|Sa|Su))*)?(?:,\s*PH)?\s*(.*)$/.exec(rule)
    if (!m) return null
    const days = m[1] ? parseDays(m[1].replace(/\s/g, '')) : new Set([0, 1, 2, 3, 4, 5, 6])
    const times = m[2].trim()
    if (!days) return null
    if (/^(off|closed)$/i.test(times)) { days.forEach((d) => { week[d] = [] }); continue }
    const ranges = []
    for (const r of times.split(',')) {
      const [a, b] = r.split('-')
      const s1 = a && toMin(a)
      const e1 = b && toMin(b.replace('+', ''))
      if (s1 == null || e1 == null) return null
      ranges.push([s1, e1])
    }
    if (!ranges.length) return null
    days.forEach((d) => { week[d] = ranges }) // later rules override earlier ones (OSM semantics)
  }
  return { week }
}

const fmt = (min) => {
  const h = Math.floor((min % 1440) / 60)
  const mm = String(min % 60).padStart(2, '0')
  const ap = h >= 12 ? 'PM' : 'AM'
  return `${h % 12 || 12}${mm === '00' ? '' : `:${mm}`} ${ap}`
}

/** { state: 'open'|'closed'|'unknown', label } for a given time (default: now). */
export function openStatus(raw, now = new Date()) {
  const p = parseOpeningHours(raw)
  if (!raw) return { state: 'unknown', label: 'Hours not listed' }
  if (!p) return { state: 'unknown', label: raw }
  if (p.always) return { state: 'open', label: 'Open 24 hours' }
  const day = (now.getDay() + 6) % 7 // JS Sunday=0 -> Mo=0
  const t = now.getHours() * 60 + now.getMinutes()
  // today's ranges + yesterday's ranges that run past midnight
  for (const [a, b] of p.week[day]) {
    const end = b <= a ? b + 1440 : b
    if (t >= a && t < end) return { state: 'open', label: `Open · closes ${fmt(end)}`, closingSoon: end - t <= 60 }
  }
  for (const [a, b] of p.week[(day + 6) % 7]) {
    if (b <= a && t < b) return { state: 'open', label: `Open · closes ${fmt(b)}`, closingSoon: b - t <= 60 }
  }
  for (let k = 0; k < 7; k++) {
    const d = (day + k) % 7
    const next = p.week[d].map(([a]) => a).filter((a) => k > 0 || a > t).sort((x, y) => x - y)[0]
    if (next != null) return { state: 'closed', label: `Closed · opens ${k === 0 ? '' : k === 1 ? 'tomorrow ' : `${DAY_NAMES[d].slice(0, 3)} `}${fmt(next)}` }
  }
  return { state: 'closed', label: 'Closed' }
}

/** Weekly table rows: [{ day, text, today }] or null. */
export function weeklyTable(raw, now = new Date()) {
  const p = parseOpeningHours(raw)
  if (!p) return null
  const today = (now.getDay() + 6) % 7
  return DAY_NAMES.map((d, i) => ({
    day: d, today: i === today,
    text: p.always ? 'Open 24 hours' : p.week[i].length ? p.week[i].map(([a, b]) => `${fmt(a)} – ${fmt(b)}`).join(', ') : 'Closed',
  }))
}
