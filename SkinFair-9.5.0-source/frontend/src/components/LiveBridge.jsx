import { useEffect } from 'react'
import { useAuth } from '../context/AuthContext'
import { useToast } from '../context/ToastContext'
import { CLASS_META } from '../utils/classes'
import { notify } from '../utils/desktop'
import { addNotification, connectNotifications, onNotificationsSeen, syncNotifications } from '../utils/notifications'
import { markDot } from '../utils/dots'
import { playTone, VIBRATION, vibrate } from '../utils/sound'
import { isLocal, liveState, restartLive, startLive, stopLive, useLiveEvent } from '../utils/live'
import { backgroundSeen, initPush, isNative, nativeNotify, onResume, startBackgroundCheck, syncAppointmentNotices, takeNotificationLink } from '../utils/native'
import { appointmentApi, notificationApi, pushApi } from '../utils/api'
import { useNavigate } from 'react-router-dom'

// every live event goes to the bell's list, and to a system notification on the phone (always) and on the
// computer (when the app is not the window in front)
const pop = (title, body, kind = 'info', link = '', key) => {
  addNotification({ title, text: body, kind, link, key })
  markDot(link)   // red dot on the menu item it belongs to, until that page is opened
  if (isNative) nativeNotify(title, body)
  else if (document.hidden || !document.hasFocus()) notify(title, body)
}
const cls = (c) => (c && CLASS_META[c] ? CLASS_META[c].name : c || '')

/** Keeps the live connection open while signed in and turns events into pop-ups and notifications. */
export default function LiveBridge() {
  const { user, refresh } = useAuth()
  const toast = useToast()
  const nav = useNavigate()
  // phone app: register for push notifications once signed in (only in builds with Firebase set up)
  useEffect(() => {
    if (!user) return
    initPush((token) => pushApi.register(token), (data) => {
      if (data?.type?.startsWith('appointment')) nav('/appointments')
      else if (data?.type === 'dm.message') nav('/messages')
      else if (data?.case) nav(`/report/${data.case}?chat=1`)
      else if (data?.id) nav(`/report/${data.id}`)
    }).catch(() => {})
  }, [user?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!user) return undefined
    startLive()
    // alerts kept on the server: also those that came while this device was closed or offline
    connectNotifications(notificationApi)
    syncNotifications()
    const again = () => { restartLive(); syncNotifications() }
    const vis = () => { if (!document.hidden) again(); else syncNotifications() }
    document.addEventListener('visibilitychange', vis)
    window.addEventListener('skinfair:reconnected', again)   // phone app: server found again
    const t = setInterval(() => { if (!document.hidden && liveState() !== 'live') syncNotifications() }, 120000)
    return () => {
      stopLive(); clearInterval(t); connectNotifications(null)
      document.removeEventListener('visibilitychange', vis); window.removeEventListener('skinfair:reconnected', again)
    }
  }, [user?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  // phone app: alerts also while SkinFair is closed (a background check about every 15 minutes), and a tapped
  // phone notification opens its page
  useEffect(() => {
    if (!user || !isNative) return undefined
    onNotificationsSeen(backgroundSeen)
    notificationApi.deviceToken().then((d) => startBackgroundCheck(d.token)).catch(() => {})
    appointmentApi.list('upcoming').then(syncAppointmentNotices).catch(() => {})   // 9.13: day-before reminders on the phone
    const open = () => takeNotificationLink().then((l) => { if (l) nav(l) })
    open()
    let off = () => {}
    onResume(open).then((f) => { off = f })
    return () => { off(); onNotificationsSeen(null) }
  }, [user?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  useLiveEvent(['prediction.create', 'prediction.review', 'user.created'], (ev) => {
    if (ev.type === 'prediction.create') {
      // wait a moment: this screen may be the one that made the analysis
      setTimeout(() => {
        if (isLocal(ev.id)) return
        const mineFromElsewhere = ev.by_id === String(user?.id)
        if (!mineFromElsewhere) return   // the care team hears about it from analysis.lesion (kept on the server too)
        const title = 'New analysis from your other device'
        toast.info(title, cls(ev.class))
        pop(title, cls(ev.class), 'analysis', `/report/${ev.id}`, `a-${ev.id}`)
      }, 1500)
    } else if (ev.type === 'prediction.review' && ev.by_id !== String(user?.id)) {
      const body = `${ev.by || 'A doctor'} marked the analysis as ${ev.status || 'reviewed'}`
      toast.info('Doctor review', body)
      pop('Doctor review', body, 'review', ev.id ? `/report/${ev.id}` : '/history')
    } else if (ev.type === 'user.created') {
      toast.info('New account', ev.email || '')
      pop('New account', ev.email || '', 'account', '/users')
    }
  })
  // appointments and case messages (the server sends each to the right people only)
  useLiveEvent(['appointment.', 'case.message'], (ev) => {
    if (ev.type === 'case.message') {
      if (ev.by_id === String(user?.id)) return
      if (window.location.pathname === `/report/${ev.case}`) return   // the chat is open: it updates itself
      playTone('message')
      toast.info(ev.title || 'New message', ev.text || '')
      pop(ev.title || 'New message', ev.text || '', 'message', `/report/${ev.case}?chat=1`, `c-${ev.id}`)
    } else if (ev.title) {
      toast.info(ev.title, ev.text || '')
      pop(ev.title, ev.text || '', 'appointment', '/appointments', ev.id ? `${ev.type}-${ev.id}` : undefined)
    }
  })
  // direct messages and diagnoses from the care team
  useLiveEvent(['dm.message'], (ev) => {
    if (ev.by_id === String(user?.id) || ev.silent) return
    playTone('message'); vibrate(VIBRATION.message)
    const link = ev.thread === String(user?.id) ? '/messages' : `/messages?u=${ev.thread}`
    const kind = /^Diagnosis/.test(ev.title || '') ? 'diagnosis' : 'message'
    const here = window.location.pathname === '/messages' && (ev.thread === String(user?.id) || new URLSearchParams(window.location.search).get('u') === ev.thread)
    if (!here || document.hidden || !document.hasFocus()) {
      if (!here) toast.info(ev.title || 'New message', 'Tap to read')
      pop(ev.title || 'New message', 'Open SkinFair to read it.', kind, link, `d-${ev.id}`)
    }
  })
  // every analysis in the clinic, lesion or skin photo (clinicians and admins); a dermoscopic override (admins)
  useLiveEvent(['analysis.skin', 'analysis.lesion', 'analysis.override'], (ev) => {
    if (ev.by_id === String(user?.id)) return
    if (ev.type === 'analysis.override') { toast.info(ev.title || 'Analysed as dermoscopic', ev.text || ''); playTone('important') }
    else { toast.info(ev.title || 'New analysis', ev.text || ''); playTone('message') }
    pop(ev.title || 'New analysis', ev.text || '', ev.type === 'analysis.override' ? 'review' : 'analysis', ev.link || '/', `${ev.type}-${ev.id}`)
  })
  // a new phone waits for approval (admins)
  useLiveEvent(['device.request'], (ev) => {
    toast.info(ev.title || 'New phone waiting', ev.text || '')
    playTone('important')
    pop(ev.title || 'New phone waiting', ev.text || '', 'account', '/admin/phones', `dev-${ev.id}`)
  })
  // a page of the app crashed for someone (admins)
  useLiveEvent(['app.crash'], (ev) => {
    toast.error(ev.title || 'App error reported', ev.text || '')
    playTone('important')
    pop(ev.title || 'App error reported', ev.text || '', 'account', '/audit', `crash-${ev.id}-${Date.now() >> 16}`)
  })
  // account requests (super admins) and the decision (the person who asked)
  useLiveEvent(['role.'], (ev) => {
    if (ev.type === 'role.decision') { refresh().catch(() => {}); ev.accepted ? toast.success(ev.title, ev.text) : toast.info(ev.title, ev.text) }
    else toast.info(ev.title || 'Account request', ev.text || '')
    pop(ev.title || 'Account request', ev.text || '', ev.type === 'role.request' ? 'account' : 'review', ev.type === 'role.request' ? '/admin/requests' : '/', `${ev.type}-${ev.id}-${Date.now() >> 16}`)
  })
  // alerts: the full-screen alert (AlertCenter) plays the tone; here the bell list and the system notification
  useLiveEvent(['dm.alert', 'dm.ack'], (ev) => {
    if (ev.type === 'dm.alert') {
      if (ev.thread !== String(user?.id)) return
      pop(ev.title || 'Alert', ev.text || '', 'alert', '/messages', `al-${ev.id}`)
    } else {
      toast.success(ev.title || 'Alert acknowledged', ev.text || '')
      playTone('info')
      pop(ev.title || 'Alert acknowledged', ev.text || '', 'review', `/messages?u=${ev.thread}`, `ack-${ev.id}`)
    }
  })
  return null
}
