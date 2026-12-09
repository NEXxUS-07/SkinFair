/** Phone app: keeps the connection to the clinic's server alive by itself.
 *  When the server cannot be reached (computer restarted, new internet address, phone changed network) the app
 *  stays signed in, shows a small "reconnecting" bar and looks for the server again: right away, then with growing
 *  pauses, and at once when the app comes back to the screen or the network returns. */
import { useEffect, useState } from 'react'
import { findServer, isNative, onResume } from './native'

let state = 'ok'          // ok | down
let timer = null
let attempt = 0
let running = false
const subs = new Set()
const set = (s) => { if (state !== s) { state = s; subs.forEach((f) => f(s)) } }
export const connectionState = () => state

async function tryOnce() {
  if (running) return false
  running = true
  try {
    const r = await findServer()
    if (r.ok) {
      attempt = 0
      clearTimeout(timer); timer = null
      set('ok')
      window.dispatchEvent(new CustomEvent('skinfair:reconnected', { detail: r }))
      return true
    }
  } finally { running = false }
  return false
}

function schedule() {
  clearTimeout(timer)
  const wait = Math.min(60000, 3000 * 2 ** Math.min(attempt, 5))   // 3 s, 6 s, 12 s … up to 1 min
  attempt += 1
  timer = setTimeout(async () => { if (!(await tryOnce())) schedule() }, wait)
}

/** Something failed for lack of a connection: start looking for the server (no-op outside the phone app). */
export function lostConnection() {
  if (!isNative) return
  if (state === 'down' && timer) return
  set('down')
  tryOnce().then((ok) => { if (!ok) schedule() })
}

/** "Try again now" */
export const reconnectNow = () => { attempt = 0; return tryOnce().then((ok) => { if (!ok) schedule(); return ok }) }

if (isNative && typeof window !== 'undefined') {
  window.addEventListener('online', () => { if (state === 'down') reconnectNow() })
  onResume(() => { if (state === 'down') reconnectNow(); else findServer().then((r) => { if (r.ok && r.changed) window.dispatchEvent(new CustomEvent('skinfair:reconnected', { detail: r })) }).catch(() => {}) })
}

export function useConnection() {
  const [s, setS] = useState(state)
  useEffect(() => { subs.add(setS); return () => subs.delete(setS) }, [])
  return s
}
