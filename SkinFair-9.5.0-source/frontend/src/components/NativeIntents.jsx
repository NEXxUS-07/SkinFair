import { useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { isNative, onResume } from '../utils/native'

/**
 * Phone app only: a photo shared to SkinFair (Share -> SkinFair from the gallery, WhatsApp or the camera) opens
 * New analysis with it, and home-screen shortcuts (long-press the icon: "Check a spot", "My history") open their page.
 */
export default function NativeIntents() {
  const nav = useNavigate()
  useEffect(() => {
    if (!isNative) return undefined
    let alive = true
    const cleanups = []
    ;(async () => {
      const { registerPlugin } = await import('@capacitor/core')
      const SharedImage = registerPlugin('SharedImage')
      const take = async () => {
        try {
          const r = await SharedImage.take()
          if (!alive || !r?.data) return
          const bin = atob(r.data)
          const bytes = new Uint8Array(bin.length)
          for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
          const ext = (r.type || 'image/jpeg').split('/')[1] || 'jpg'
          nav('/predict', { state: { file: new File([bytes], `shared_${Date.now()}.${ext}`, { type: r.type || 'image/jpeg' }) } })
        } catch { /* plugin missing in an older app build */ }
      }
      take()
      const l = await SharedImage.addListener('shared', take).catch(() => null)
      if (l) cleanups.push(() => l.remove())
      cleanups.push(await onResume(take))
      const { App } = await import('@capacitor/app')
      const open = await App.addListener('appUrlOpen', ({ url }) => {
        const m = /^skinfair:\/\/open\/([^?#]*)(\?[^#]*)?/.exec(url || '')
        if (m) nav(`/${m[1]}${m[2] || ''}`)
      })
      cleanups.push(() => open.remove())
      // Android back button: close an open dialog first, else go back a screen; on the home screen the app is
      // minimised (not closed), so it reopens instantly and stays connected
      const back = await App.addListener('backButton', () => {
        const dialog = document.querySelector('[role="dialog"] [aria-label="Close"], [role="dialog"] button[aria-label^="Close"]')
        if (dialog) { dialog.click(); return }
        const path = window.location.pathname
        if (path === '/' || path === '/login' || path === '/connect') { App.minimizeApp().catch(() => {}); return }
        if ((window.history.state?.idx ?? 0) > 0) nav(-1)
        else nav('/', { replace: true })
      })
      cleanups.push(() => back.remove())
    })()
    return () => { alive = false; cleanups.forEach((f) => { try { f?.() } catch { /* ignore */ } }) }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  return null
}
