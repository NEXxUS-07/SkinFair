import { ONLINE_SERVER, getServer, isNative, nativeShare } from './native'

const local = (u) => /\/\/(localhost|127\.|0\.0\.0\.0|\[::1\])/.test(u || '')

/** The address other people can open to get SkinFair: the phone's own clinic server, else this page's address,
 *  else the clinic's fixed internet address (a desktop-only address like 127.0.0.1 is no use to anyone else). */
export function appBase() {
  const here = isNative ? getServer() : window.location.origin
  return (here && !local(here) ? here : ONLINE_SERVER).replace(/\/+$/, '')
}

/** Links for the app: the landing page (on the Android-app or web-app choice), the APK file and the web app. */
export const appLinks = (base = appBase()) => ({
  choose: `${base}/get-app`, apk: `${base}/get-app?app=apk`, web: `${base}/get-app?app=web`,   // the themed landing page
  apkFile: `${base}/download/skinfair-ai.apk`, webApp: `${base}/`,
})

/** Share the app: the phone's share sheet (WhatsApp, SMS, e-mail…), the browser's share sheet, or copy the link.
 *  Returns 'shared' | 'copied' | 'cancelled'. */
export async function shareApp(kind = 'choose') {
  const url = appLinks()[kind] || appLinks().choose
  const text = kind === 'apk' ? 'Install the SkinFair app for Android:' : kind === 'web' ? 'Open SkinFair in your browser:' : 'Get the SkinFair skin check app (Android or web):'
  try {
    if (isNative) { await nativeShare({ title: 'SkinFair', text, url, dialogTitle: 'Share the SkinFair app' }); return 'shared' }
    if (navigator.share) { await navigator.share({ title: 'SkinFair', text, url }); return 'shared' }
  } catch (e) {
    if (e?.name === 'AbortError' || /cancel/i.test(e?.message || '')) return 'cancelled'
  }
  try { await navigator.clipboard.writeText(`${text} ${url}`); return 'copied' } catch { return 'cancelled' }
}
