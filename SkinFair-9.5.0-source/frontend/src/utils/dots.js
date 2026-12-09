/** Red dots in the menu: when a notification arrives (message, review, appointment, new account, app error...),
 *  the menu item it belongs to gets a red dot until that page is opened. Kept on this device. */
import { useEffect, useState } from 'react'
import { ALL_NAV } from '../components/nav'

const KEY = 'skinfair.dots'
const subs = new Set()
// pages that are not menu items themselves, and the menu item they belong to
const ALIASES = [[/^\/report\//, '/history'], [/^\/skin-analysis\//, '/history'], [/^\/admin\//, '/admin'], [/^\/conditions\//, '/library']]

function read() {
  try { const v = JSON.parse(localStorage.getItem(KEY) || '[]'); return Array.isArray(v) ? v : [] } catch { return [] }
}
function write(list) {
  try { localStorage.setItem(KEY, JSON.stringify(list)) } catch { /* private mode */ }
  subs.forEach((f) => f(list))
}

/** The menu item ("to") a link or page path belongs to, or null. */
export function navFor(link) {
  if (!link) return null
  const path = String(link).split(/[?#]/)[0] || '/'
  const alias = ALIASES.find(([re]) => re.test(path))
  if (alias) return alias[1]
  let best = null
  for (const n of ALL_NAV) {
    const hit = n.to === '/' ? path === '/' : path === n.to || path.startsWith(`${n.to}/`)
    if (hit && (!best || n.to.length > best.length)) best = n.to
  }
  return best
}

export function markDot(link) {
  const to = navFor(link)
  if (!to) return
  // already looking at it: nothing new to point at
  if (typeof document !== 'undefined' && !document.hidden && navFor(window.location.pathname) === to) return
  const list = read()
  if (!list.includes(to)) write([...list, to])
}

export function clearDot(pathname) {
  const to = navFor(pathname)
  const list = read()
  if (to && list.includes(to)) write(list.filter((x) => x !== to))
}

export const clearAllDots = () => write([])

export function useDots() {
  const [list, setList] = useState(read)
  useEffect(() => {
    subs.add(setList)
    const st = (e) => { if (e.key === KEY) setList(read()) }
    window.addEventListener('storage', st)
    return () => { subs.delete(setList); window.removeEventListener('storage', st) }
  }, [])
  return list
}

/** A small red dot; `className` positions it. */
export const dotClass = 'h-2.5 w-2.5 flex-none rounded-full bg-red-500 ring-2 ring-surface'
