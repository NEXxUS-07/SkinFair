// 10.2 in-app phone update: one download inside the app (no extra files in Downloads), checked, then Android's installer.
import { Capacitor } from '@capacitor/core'
import { getServer, isNative } from './native'
import { cmpVersion } from '../components/UpdateBanner'

let plugin = null
export function updater() {
  if (!isNative || !Capacitor.isPluginAvailable('AppUpdater')) return null   // apps before 10.2 do not have it
  if (!plugin) plugin = Capacitor.registerPlugin('AppUpdater')
  return plugin
}

/** What the connected server offers, compared with the installed app. */
export async function checkOffer() {
  const server = getServer() || (isNative ? '' : window.location.origin)
  if (!server) throw new Error('Not connected to a SkinFair server')
  const res = await fetch(`${server}/api/app/version`, { cache: 'no-store', headers: { 'ngrok-skip-browser-warning': '1' } })
  if (!res.ok) throw new Error('The server did not answer')
  const v = await res.json()
  let mine = ''
  try { const { App } = await import('@capacitor/app'); mine = (await App.getInfo()).version } catch { /* web */ }
  return { ...v, url: v.url ? `${server}${v.url}` : '', mine, newer: !!(v.available && v.version && mine && cmpVersion(v.version, mine) > 0) }
}
