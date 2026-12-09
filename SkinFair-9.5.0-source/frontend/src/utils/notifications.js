/** Notification centre: the live events this device received (messages, diagnoses, reviews, check-ups, analyses),
 *  kept on this device so the bell can list them, with read / unread. */
import { useEffect, useState } from 'react'

const KEY = 'skinfair.notifications'
const MAX = 60
const subs = new Set()

function read() {
  try { const v = JSON.parse(localStorage.getItem(KEY) || '[]'); return Array.isArray(v) ? v : [] } catch { return [] }
}
function write(list) {
  try { localStorage.setItem(KEY, JSON.stringify(list.slice(0, MAX))) } catch { /* private mode */ }
  subs.forEach((f) => f(list.slice(0, MAX)))
}

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i
const refOf = (key) => (String(key || '').match(UUID) || [])[0]
let server = null   // the notifications API, set by connectNotifications (keeps this file free of the api import)

/** kind: message | diagnosis | review | appointment | analysis | account | info */
export function addNotification({ title, text = '', link = '', kind = 'info', key }) {
  const list = read()
  const ref = refOf(key)
  if (key && list.some((n) => n.key === key || (ref && n.ref === ref))) return
  write([{ id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, key, ref, title, text, link, kind, at: Date.now(), read: false }, ...list])
}
export const markRead = (id) => {
  const list = read()
  const n = list.find((x) => x.id === id)
  write(list.map((x) => (x.id === id ? { ...x, read: true } : x)))
  if (server && n) server.read(n.srv ? { ids: [n.srv] } : n.ref ? { refs: [n.ref] } : null)?.catch?.(() => {})
}
export const markAllRead = () => { write(read().map((n) => ({ ...n, read: true }))); server?.read({}).catch(() => {}) }
export const clearNotifications = () => { write([]); server?.clear().catch(() => {}) }

/** Kind of an alert kept on the server (its live event type) as the bell shows it. */
const KIND = (t) => (t.startsWith('analysis.override') || t === 'prediction.review' || t === 'case.assigned' ? 'review' : t.startsWith('analysis') ? 'analysis'
  : t.startsWith('appointment') || t === 'spot.due' ? 'appointment' : t === 'case.message' || t.startsWith('dm.') ? 'message'
    : t === 'consult.answered' ? 'diagnosis' : t === 'app.crash' ? 'alert' : 'account')

/** The alerts kept on the server for this person: added to the bell (also those that came while the app was closed),
 *  and read on another device shows as read here. */
export async function syncNotifications() {
  if (!server) return
  let got
  try { got = await server.list({ limit: 60 }) } catch { return }
  const list = read()
  const byRef = new Map(list.filter((n) => n.ref).map((n) => [n.ref, n]))
  const add = []
  for (const s of got.items || []) {
    const ref = s.ref || s.id
    const have = byRef.get(ref)
    if (have) { have.srv = s.id; if (s.read) have.read = true; continue }
    add.push({ id: `srv-${s.id}`, srv: s.id, key: `srv-${s.id}`, ref, title: s.title, text: s.text, link: s.link,
      kind: KIND(s.kind || ''), at: Date.parse(s.created_at) || Date.now(), read: !!s.read })
  }
  write([...add, ...list].sort((a, b) => b.at - a.at))
  const newest = (got.items || [])[0]?.created_at
  if (newest) onSeen?.(newest)
}
let onSeen = null
/** Told the time of the newest alert on the server that this device has listed (the phone's background check). */
export function onNotificationsSeen(f) { onSeen = f }
export function connectNotifications(api) { server = api }
export const forgetNotifications = () => { try { localStorage.removeItem(KEY) } catch { /* ignore */ } subs.forEach((f) => f([])) }

export function useNotifications() {
  const [list, setList] = useState(read)
  useEffect(() => {
    subs.add(setList)
    const st = (e) => { if (e.key === KEY) setList(read()) }   // other tabs
    window.addEventListener('storage', st)
    return () => { subs.delete(setList); window.removeEventListener('storage', st) }
  }, [])
  return { list, unread: list.filter((n) => !n.read).length }
}
