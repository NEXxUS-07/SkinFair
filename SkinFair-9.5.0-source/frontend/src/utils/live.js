/**
 * Live updates from the server (GET /api/events, Server-Sent Events) for the signed-in user.
 * Uses fetch streaming so the Android app can send its token header (EventSource cannot).
 * Every event is re-broadcast as a window "skinfair:live" event; pages listen with useLiveEvent().
 * Reconnects by itself with back-off, and again when the app returns to the foreground.
 * Some internet links hold a stream back and deliver it in batches: when the stream does not say hello within a few
 * seconds (or keeps failing), this device switches to asking every moment instead (long polling, /api/events/poll),
 * which works through any link. Either way pages get the same events.
 */
import { useEffect, useRef } from 'react'
import { apiBase, refreshSession } from './api'
import { getAccessToken, isNative } from './native'

const listeners = new Set()
let ctrl = null
let state = 'off' // off | connecting | live
const stateListeners = new Set()
const setState = (s) => { state = s; stateListeners.forEach((f) => f(s)) }
export const liveState = () => state
export function onLiveState(f) { stateListeners.add(f); return () => stateListeners.delete(f) }

// analyses made on this screen: no "new analysis" pop-up for them
const mine = new Set()
export const markLocal = (id) => { if (id) mine.add(String(id)) }
export const isLocal = (id) => mine.has(String(id))

function emit(ev) {
  listeners.forEach((f) => { try { f(ev) } catch { /* a listener must not break the stream */ } })
  window.dispatchEvent(new CustomEvent('skinfair:live', { detail: ev }))
}

// the server sends a ping every 15 s: silence for longer means the connection died quietly (phone changed network,
// the internet link dropped): give up on it and reconnect, instead of waiting for ever
const SILENCE_MS = 40000
let connectedOnce = false

const HELLO_MS = 6000            // a working stream says hello at once; silence means the link holds it back
// stream | poll. Once a link needed the backup channel, start with it again for the next hour (live at once instead
// of after HELLO_MS), then try the stream again: one open stream costs one request, the backup asks every 25 s
const POLL_KEY = 'skinfair_live_poll'
let mode = (() => { try { return Date.now() - Number(localStorage.getItem(POLL_KEY) || 0) < 3600000 ? 'poll' : 'stream' } catch { return 'stream' } })()
const usePoll = () => { mode = 'poll'; try { localStorage.setItem(POLL_KEY, String(Date.now())) } catch { /* private mode */ } }
let streamFailures = 0
export const liveMode = () => mode
const cid = (() => {
  try {
    let v = sessionStorage.getItem('skinfair_live_cid')
    if (!v) { v = `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`; sessionStorage.setItem('skinfair_live_cid', v) }
    return v
  } catch { return `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}` }
})()

function authHeaders(extra = {}) {
  const headers = { ...extra }
  if (isNative) { headers['X-Auth-Mode'] = 'token'; headers['ngrok-skip-browser-warning'] = '1'; const t = getAccessToken(); if (t) headers.Authorization = `Bearer ${t}` }
  return headers
}

function connected() {
  setState('live')
  // events sent while this device was not connected are not stored: tell every screen to catch up now
  emit({ type: 'live.reconnected', first: !connectedOnce })
  connectedOnce = true
}

async function openOnce(outer) {
  const attempt = new AbortController()
  const stop = () => attempt.abort()
  outer.addEventListener('abort', stop)
  let last = Date.now()
  let hello = false
  let opened = false
  const started = Date.now()
  const watchdog = setInterval(() => {
    if (Date.now() - last > SILENCE_MS) attempt.abort()
    if (!hello && Date.now() - started > HELLO_MS) { usePoll(); attempt.abort() }
  }, 1000)
  try {
    await readStream(attempt.signal, () => { last = Date.now(); opened = true }, () => { hello = true; streamFailures = 0 })
  } catch (e) {
    // the server answered but the stream broke before saying hello, twice: the link is the problem, not the server
    if (opened && !hello && !outer.aborted && !e.retryNow && ++streamFailures >= 2) usePoll()
    throw e
  } finally {
    clearInterval(watchdog)
    outer.removeEventListener('abort', stop)
  }
}

async function pollLoop(outer) {
  let wait = 0   // the first ask answers at once (live now, plus anything missed); then each ask waits for news
  for (;;) {
    if (outer.aborted) return
    const r = await fetch(`${apiBase()}/api/events/poll?cid=${cid}&wait=${wait}`, { headers: authHeaders(), credentials: isNative ? 'omit' : 'include', signal: outer, cache: 'no-store' })
    if (r.status === 401) { await refreshSession(); continue }
    if (!r.ok) throw new Error(`poll ${r.status}`)
    const { events = [] } = await r.json()
    wait = 25
    for (const ev of events) {
      if (ev.type === 'hello') connected()
      else emit(ev)
    }
    if (state !== 'live') connected()
  }
}

async function readStream(signal, alive, onHello) {
  const headers = authHeaders({ Accept: 'text/event-stream' })
  const r = await fetch(`${apiBase()}/api/events`, { headers, credentials: isNative ? 'omit' : 'include', signal, cache: 'no-store' })
  if (r.status === 401) { await refreshSession(); throw Object.assign(new Error('refreshed'), { retryNow: true }) }
  if (!r.ok || !r.body) throw new Error(`events ${r.status}`)
  alive()
  const reader = r.body.getReader()
  const dec = new TextDecoder()
  let buf = ''
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    alive()
    buf += dec.decode(value, { stream: true })
    let i
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const block = buf.slice(0, i)
      buf = buf.slice(i + 2)
      const data = block.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).join('\n')
      if (!data) continue
      let ev
      try { ev = JSON.parse(data) } catch { continue /* ignore a broken event */ }
      if (ev.type === 'hello') { onHello(); connected() } else emit(ev)
    }
  }
}

export function startLive() {
  if (ctrl) return
  ctrl = new AbortController()
  const { signal } = ctrl
  let delay = 1000
  ;(async () => {
    while (!signal.aborted) {
      setState('connecting')
      const was = mode
      try { if (mode === 'poll') await pollLoop(signal); else await openOnce(signal); delay = 1000 } catch (e) {
        if (signal.aborted) break
        if (e.retryNow) continue
        if (was !== mode) { delay = 1000; continue }   // just switched to the backup channel: start it now
      }
      if (signal.aborted) break
      setState('connecting')
      await new Promise((res) => setTimeout(res, delay))
      delay = Math.min(delay * 2, 30000)
    }
    setState('off')
  })()
}

/** Backup channel: the app is closing, so say goodbye at once (others see "offline" now, not after half a minute). */
function signOff() {
  if (mode !== 'poll' || !connectedOnce) return
  try {
    const csrf = document.cookie.split('; ').find((c) => c.startsWith('sf_csrf='))?.split('=')[1]
    fetch(`${apiBase()}/api/events/poll?cid=${cid}`, { method: 'DELETE', keepalive: true, credentials: isNative ? 'omit' : 'include',
      headers: authHeaders(csrf ? { 'X-CSRF-Token': decodeURIComponent(csrf) } : {}) }).catch(() => {})
  } catch { /* closing anyway */ }
}
if (typeof window !== 'undefined') window.addEventListener('pagehide', signOff)

export function stopLive() { ctrl?.abort(); ctrl = null; setState('off') }
export function restartLive() { stopLive(); startLive() }

/** Run handler(event) for live events whose type starts with one of the prefixes. */
export function useLiveEvent(prefixes, handler) {
  const ref = useRef(handler)
  ref.current = handler
  useEffect(() => {
    const list = [].concat(prefixes)
    const f = (ev) => { if (list.some((p) => ev.type?.startsWith(p))) ref.current(ev) }
    listeners.add(f)
    return () => listeners.delete(f)
  }, [String(prefixes)]) // eslint-disable-line react-hooks/exhaustive-deps
}
