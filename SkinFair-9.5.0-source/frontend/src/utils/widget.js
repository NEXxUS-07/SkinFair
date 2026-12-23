// 10.3: data for the Android home screen widget (UV today, next check-up). Stored with @capacitor/preferences
// (Android SharedPreferences "CapacitorStorage", key "sf_widget") which the widget reads natively. No diagnosis
// or names are stored. Older app builds (10.2 and before) have no widget plugin: then this does nothing.
import { Capacitor } from '@capacitor/core'
import { appointmentApi, recheckApi } from './api'
import { parseTime } from './clock'

const KEY = 'sf_widget'
const on = () => Capacitor.getPlatform() === 'android' && Capacitor.isPluginAvailable('HomeWidget')
export const localDay = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

export async function widgetSync(part) {
  if (!on()) return
  try {
    const { Preferences } = await import('@capacitor/preferences')
    const cur = JSON.parse((await Preferences.get({ key: KEY })).value || '{}')
    await Preferences.set({ key: KEY, value: JSON.stringify({ ...cur, ...part }) })
    await Capacitor.registerPlugin('HomeWidget').refresh()
  } catch { /* widget is optional */ }
}

/** The earliest upcoming appointment or photo re-check, for the widget. */
export async function syncNextCheck() {
  if (!on()) return
  try {
    const [appts, rechecks] = await Promise.all([appointmentApi.list('upcoming').catch(() => []), recheckApi.list().catch(() => [])])
    const items = [
      ...(appts || []).filter((a) => a.scheduled_at).map((a) => ({ at: parseTime(a.scheduled_at).getTime(), kind: 'Appointment' })),
      ...(rechecks || []).filter((r) => r.due_at).map((r) => ({ at: parseTime(r.due_at).getTime(), kind: 'Photo re-check' })),
    ].filter((x) => x.at > Date.now() - 2 * 3600e3).sort((a, b) => a.at - b.at)
    await widgetSync({ nextAt: items[0]?.at || 0, nextKind: items[0]?.kind || '' })
  } catch { /* optional */ }
}
