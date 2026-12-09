import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ChevronLeft, ChevronRight, Pause, Play, X } from 'lucide-react'

const KEY = 'skinfair_tour'
const STEPS = [
  ['/', 'Dashboard', "Today's work at a glance, the UV index, and a 3D body showing where every analysed spot is, coloured by risk."],
  ['/predict', 'New analysis', 'Add a photo: the AI checks the photo quality, then gives an explained result with a heat map, the ABCDE check and where the spot is on the body.'],
  ['/predict?mode=live', 'Live camera', 'Point the camera at the skin: coaching for a sharp photo and a live prediction, smoothed over several frames.'],
  ['/history', 'Patients', 'Every analysis with search, filters and CSV export. Patient records are private to their clinic.'],
  ['/timeline', 'Lesion tracking', 'Photos of the same spot over time, with automatic change detection for size, colour and border.'],
  ['/reviews', 'Doctor review', 'Doctors confirm or correct the AI. The performance tab shows accuracy on your own patients and fairness across skin tones.'],
  ['/appointments', 'Appointments and chat', 'Patients ask for a check-up from a result; doctors book it in person, by phone or by private video call, and chat securely with photos.'],
  ['/analytics', 'Analytics', 'Workload per day, risk mix, review turnaround, busiest hours and the nightly AI self-test.'],
  ['/care', 'Find care', 'A 3D map of dermatologists, clinics, hospitals and pharmacies nearby, with opening hours and directions.'],
  ['/phone-camera', 'Phone as camera', 'Use a phone as a smooth live camera for the computer and analyse what it captures.'],
  ['/library', 'Conditions and medicines', 'Plain-language guides with pictures for every condition the AI knows.'],
  ['/settings?tab=appearance', 'Make it yours', 'Light or dark, six colour themes, text in English or Hindi, and the date and time format.'],
]
const listeners = new Set()
export function startPresentation() { try { sessionStorage.setItem(KEY, '0') } catch { /* blocked */ } listeners.forEach((f) => f(0)) }

/** Presentation mode: walks through the main screens with a caption, by itself (8 s per screen) or step by step. */
export default function PresentationMode() {
  const nav = useNavigate()
  const [step, setStep] = useState(() => { try { const v = sessionStorage.getItem(KEY); return v == null ? null : Number(v) } catch { return null } })
  const [playing, setPlaying] = useState(true)
  useEffect(() => { listeners.add(setStep); return () => listeners.delete(setStep) }, [])
  useEffect(() => {
    if (step == null) return
    try { sessionStorage.setItem(KEY, String(step)) } catch { /* blocked */ }
    nav(STEPS[step][0])
  }, [step]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (step == null || !playing) return undefined
    const t = setTimeout(() => setStep((s) => (s + 1 < STEPS.length ? s + 1 : (stop(), null))), 8000)
    return () => clearTimeout(t)
  }, [step, playing])
  const stop = () => { try { sessionStorage.removeItem(KEY) } catch { /* blocked */ } setStep(null) }
  useEffect(() => {
    if (step == null) return undefined
    const key = (e) => { if (e.key === 'Escape') stop(); if (e.key === 'ArrowRight') setStep((s) => Math.min(STEPS.length - 1, s + 1)); if (e.key === 'ArrowLeft') setStep((s) => Math.max(0, s - 1)); if (e.key === ' ') { e.preventDefault(); setPlaying((p) => !p) } }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [step])
  if (step == null) return null
  const [, title, text] = STEPS[step]
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-[calc(5.5rem+var(--sab,0px))] z-[90] flex justify-center px-4 lg:bottom-6">
      <div className="pointer-events-auto w-full max-w-2xl animate-pop rounded-3xl bg-ink/95 p-5 text-surface shadow-pop backdrop-blur">
        <div className="flex items-start gap-4">
          <span className="flex h-10 w-10 flex-none items-center justify-center rounded-2xl bg-brand-500 text-sm font-extrabold text-white">{step + 1}</span>
          <div className="min-w-0 flex-1"><p className="text-lg font-extrabold">{title}</p><p className="mt-0.5 text-sm opacity-80">{text}</p></div>
          <button onClick={stop} aria-label="Exit presentation" className="rounded-full p-1.5 opacity-70 hover:opacity-100"><X className="h-5 w-5" /></button>
        </div>
        <div className="mt-4 flex items-center gap-3">
          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/15"><div className="h-full rounded-full bg-brand-400 transition-all" style={{ width: `${((step + 1) / STEPS.length) * 100}%` }} /></div>
          <button onClick={() => setStep((s) => Math.max(0, s - 1))} aria-label="Previous" className="rounded-full p-1.5 hover:bg-white/10"><ChevronLeft className="h-5 w-5" /></button>
          <button onClick={() => setPlaying((p) => !p)} aria-label={playing ? 'Pause' : 'Play'} className="rounded-full p-1.5 hover:bg-white/10">{playing ? <Pause className="h-5 w-5" /> : <Play className="h-5 w-5" />}</button>
          <button onClick={() => setStep((s) => Math.min(STEPS.length - 1, s + 1))} aria-label="Next" className="rounded-full p-1.5 hover:bg-white/10"><ChevronRight className="h-5 w-5" /></button>
          <span className="text-xs tabular-nums opacity-70">{step + 1}/{STEPS.length}</span>
        </div>
      </div>
    </div>
  )
}
