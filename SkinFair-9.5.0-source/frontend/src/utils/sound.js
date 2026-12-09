/** App sounds, made with the Web Audio API (no audio files): a soft chime for messages and three alert tones.
 *  - message:   two soft notes
 *  - done:      bright rising arpeggio when an analysis is ready
 *  - info:      gentle three-note rising chime
 *  - important: bright double bell
 *  - urgent:    clinical alarm (high-low pulses), repeated by the caller until acknowledged
 *  The user can turn sounds off in Settings (kept on this device). */
const KEY = 'skinfair.sounds'
let ctx = null

export const soundsOn = () => { try { return localStorage.getItem(KEY) !== 'off' } catch { return true } }
export const setSoundsOn = (on) => { try { localStorage.setItem(KEY, on ? 'on' : 'off') } catch { /* ignore */ } }

function audio() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext
    if (!AC) return null
    ctx = new AC()
  }
  if (ctx.state === 'suspended') ctx.resume().catch(() => {})
  return ctx
}

// browsers only allow sound after the first tap / key press: wake the audio up then, once
export function unlockAudio() {
  const go = () => { audio(); window.removeEventListener('pointerdown', go); window.removeEventListener('keydown', go) }
  window.addEventListener('pointerdown', go, { once: true })
  window.addEventListener('keydown', go, { once: true })
}

function note(c, freq, start, dur, { type = 'sine', gain = 0.18, attack = 0.012 } = {}) {
  const o = c.createOscillator()
  const g = c.createGain()
  o.type = type
  o.frequency.setValueAtTime(freq, start)
  g.gain.setValueAtTime(0.0001, start)
  g.gain.exponentialRampToValueAtTime(gain, start + attack)
  g.gain.exponentialRampToValueAtTime(0.0001, start + dur)
  o.connect(g).connect(c.destination)
  o.start(start)
  o.stop(start + dur + 0.05)
}
// a bell: a fundamental plus softer overtones
function bell(c, freq, start, dur, gain = 0.16) {
  note(c, freq, start, dur, { gain })
  note(c, freq * 2.01, start, dur * 0.6, { gain: gain * 0.35 })
  note(c, freq * 3.02, start, dur * 0.35, { gain: gain * 0.15 })
}

const TONES = {
  done: (c, t) => { bell(c, 523.3, t, 0.4, 0.11); bell(c, 659.3, t + 0.1, 0.4, 0.11); bell(c, 784, t + 0.2, 0.45, 0.11); bell(c, 1046.5, t + 0.3, 0.9, 0.12) },
  message: (c, t) => { bell(c, 880, t, 0.35, 0.1); bell(c, 1318.5, t + 0.12, 0.5, 0.09) },
  info: (c, t) => { bell(c, 659.3, t, 0.5, 0.12); bell(c, 830.6, t + 0.14, 0.5, 0.12); bell(c, 987.8, t + 0.28, 0.8, 0.12) },
  important: (c, t) => { for (const d of [0, 0.42]) { bell(c, 1046.5, t + d, 0.6, 0.2); bell(c, 1568, t + d + 0.1, 0.7, 0.14) } },
  urgent: (c, t) => {
    for (let i = 0; i < 3; i += 1) {
      note(c, 1244.5, t + i * 0.42, 0.18, { type: 'square', gain: 0.07, attack: 0.005 })
      note(c, 932.3, t + i * 0.42 + 0.2, 0.18, { type: 'square', gain: 0.07, attack: 0.005 })
    }
  },
}

/** Play a tone now. Returns false when sounds are off or the device cannot play them yet. */
export function playTone(name = 'message') {
  if (!soundsOn()) return false
  const c = audio()
  if (!c || c.state !== 'running') return false
  try { (TONES[name] || TONES.message)(c, c.currentTime + 0.02); return true } catch { return false }
}

/** Repeat a tone every `everyMs` until stop() is called (or `maxMs` passes). */
export function loopTone(name, everyMs = 2600, maxMs = 90000) {
  playTone(name)
  const started = Date.now()
  const t = setInterval(() => { if (Date.now() - started > maxMs) clearInterval(t); else playTone(name) }, everyMs)
  return () => clearInterval(t)
}

export const vibrate = (pattern) => { try { navigator.vibrate?.(pattern) } catch { /* not supported */ } }
export const VIBRATION = { message: [30], info: [60, 80, 60], important: [200, 100, 200], urgent: [500, 200, 500, 200, 500] }
