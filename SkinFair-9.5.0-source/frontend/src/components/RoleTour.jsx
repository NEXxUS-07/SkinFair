import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Bandage, BellRing, BrainCircuit, CalendarCheck, Camera, ChevronLeft, ChevronRight, ClipboardCheck, Flame, GitCompareArrows,
  MessagesSquare, Puzzle, ScanSearch, ShieldCheck, Stethoscope, ToggleLeft, Users, X,
} from 'lucide-react'

const KEY = (role) => `sf_tour_${role}`
export const tourSeen = (role) => { try { return !role || localStorage.getItem(KEY(role)) === '1' } catch { return true } }
export const resetTour = (role) => { try { localStorage.removeItem(KEY(role)) } catch { /* private mode */ } }

// one short tour per role: [icon, title, text, page to open, colour]
const TOURS = {
  patient: { hello: 'Welcome! Here is how SkinFair helps you.', steps: [
    [Camera, 'Check a spot', 'Take a close, sharp photo of a mole or a rash. You get an easy traffic-light answer in seconds.', '/predict', '#2563eb'],
    [Flame, 'See why', 'The heat map and the spot outline show exactly where the AI looked, and the ABCD check measures the spot.', '/predict', '#ea580c'],
    [Bandage, 'Scalp and wounds', 'Check hair loss or dandruff, and follow a wound or burn as it heals with a size chart.', '/checks', '#0891b2'],
    [GitCompareArrows, 'Track changes', 'Photograph the same spot again later: SkinFair tells you if it changed.', '/timeline', '#7c3aed'],
    [MessagesSquare, 'Talk to your clinic', 'Send a result to your care team, book a check-up and get reminders.', '/messages', '#16a34a'],
  ] },
  clinician: { hello: 'Welcome, doctor. Your workspace in five steps.', steps: [
    [ScanSearch, 'Analyse with evidence', 'Seven lesion classes with ranges, an uncertainty flag and a melanoma safety threshold.', '/predict', '#2563eb'],
    [Flame, 'A heat map you can trust', 'HiResCAM, checked against dermatologist outlines, plus “% of the heat on the spot” on every case.', '/predict', '#ea580c'],
    [Stethoscope, 'Review queue', 'Confirm or correct the AI, add biopsy results; agreement is tracked per skin type.', '/reviews', '#0d9488'],
    [GitCompareArrows, 'Follow patients', 'Lesion tracking with change detection, and wound healing charts in cm².', '/timeline', '#7c3aed'],
    [CalendarCheck, 'Appointments & chat', 'Every case has its own chat; book follow-ups and send reports as PDF.', '/appointments', '#16a34a'],
  ] },
  admin: { hello: 'Welcome, administrator. You can see and switch everything.', steps: [
    [Users, 'People', 'Add, approve and manage accounts, clinics and connected phones.', '/admin/users', '#2563eb'],
    [ToggleLeft, 'Features per role', 'Turn any feature on or off for patients, doctors and researchers.', '/admin/features', '#ea580c'],
    [BrainCircuit, 'AI models', 'See every model, switch optional ones and watch accuracy and drift.', '/admin/ai-models', '#7c3aed'],
    [Puzzle, 'Model plugins', 'Add a new ONNX image model with a manifest. No rebuild of the app needed.', '/admin/plugins', '#0891b2'],
    [BellRing, 'Alerts & safety', 'Send alerts, read the audit log, put the app into maintenance.', '/admin', '#dc2626'],
  ] },
}
TOURS.super_admin = TOURS.admin
TOURS.researcher = { hello: 'Welcome. Research tools at a glance.', steps: [
  [ClipboardCheck, 'Fairness metrics', 'Accuracy per skin type and sex, with confidence intervals.', '/metrics', '#2563eb'],
  [ShieldCheck, 'Model card', 'How each model was trained and tested, and its limits.', '/model', '#16a34a'],
  [Flame, 'Explanations', 'Heat maps checked against lesion outlines, SHAP on demand.', '/predict', '#ea580c'],
] }

/** Animated picture for a step: the icon in a pulsing ring with orbiting dots (transform/opacity only). */
function Art({ icon: Icon, color, k }) {
  return (
    <div key={k} className="tour-art relative mx-auto flex h-40 w-40 items-center justify-center" aria-hidden="true">
      <span className="tour-ring absolute inset-0 rounded-full" style={{ background: `${color}18` }} />
      <span className="tour-ring absolute inset-5 rounded-full" style={{ background: `${color}26`, animationDelay: '.25s' }} />
      <span className="tour-orbit absolute inset-0">{[0, 1, 2].map((i) => <span key={i} className="absolute top-0 h-2.5 w-2.5 rounded-full" style={{ left: 'calc(50% - 5px)', background: color, transform: `rotate(${i * 120}deg)`, transformOrigin: '5px 80px', opacity: 0.8 - i * 0.2 }} />)}</span>
      <span className="tour-pop relative flex h-20 w-20 items-center justify-center rounded-[28px] text-white shadow-lg" style={{ background: color }}><Icon className="h-10 w-10" /></span>
    </div>
  )
}

/** Short animated tour for the signed-in role, shown once per role on each device (Settings can show it again). */
export default function RoleTour({ role, onDone }) {
  const nav = useNavigate()
  const tour = TOURS[role] || TOURS.patient
  const [i, setI] = useState(0)
  const s = tour.steps[i]
  const done = () => { try { localStorage.setItem(KEY(role), '1') } catch { /* private mode */ } onDone() }
  const open = () => { done(); nav(s[3]) }
  const last = i === tour.steps.length - 1
  return (
    <div className="fixed inset-0 z-[79] flex items-end justify-center bg-black/50 backdrop-blur-sm sm:items-center sm:p-6" role="dialog" aria-modal="true" aria-label="Quick tour" data-testid="role-tour">
      <div className="w-full max-w-md animate-pop rounded-t-[32px] bg-surface p-6 pb-[calc(1.5rem+var(--sab,0px))] shadow-pop sm:rounded-[32px]">
        <div className="flex items-center justify-between">
          <p className="text-xs font-bold uppercase tracking-wider text-muted">{tour.hello}</p>
          <button type="button" onClick={done} aria-label="Close the tour" className="rounded-full p-1.5 text-muted hover:bg-subtle hover:text-ink"><X className="h-4 w-4" /></button>
        </div>
        <Art icon={s[0]} color={s[4]} k={`${role}-${i}`} />
        <div key={i} className="tour-text text-center">
          <h2 className="text-[24px] font-extrabold tracking-tight text-ink">{s[1]}</h2>
          <p className="mx-auto mt-2 max-w-sm text-[15px] leading-relaxed text-ink2">{s[2]}</p>
          <button type="button" onClick={open} className="mt-3 text-sm font-bold text-accent hover:underline">Show me →</button>
        </div>
        <div className="mt-6 flex items-center justify-between">
          <button type="button" onClick={() => setI(i - 1)} disabled={i === 0} aria-label="Back" className="flex h-11 w-11 items-center justify-center rounded-full ring-1 ring-line disabled:opacity-30"><ChevronLeft className="h-5 w-5" /></button>
          <div className="flex gap-1.5" aria-label={`Step ${i + 1} of ${tour.steps.length}`}>
            {tour.steps.map((x, j) => <button type="button" key={j} onClick={() => setI(j)} aria-label={`Step ${j + 1}`} className="h-2 rounded-full transition-all duration-300" style={{ width: j === i ? 24 : 8, background: j === i ? s[4] : 'rgb(var(--line))' }} />)}
          </div>
          <button type="button" onClick={() => (last ? done() : setI(i + 1))} className="inline-flex h-11 items-center gap-1 rounded-full px-5 text-sm font-bold text-white" style={{ background: s[4] }} data-testid="tour-next">
            {last ? 'Start' : <>Next <ChevronRight className="h-4 w-4" /></>}
          </button>
        </div>
      </div>
    </div>
  )
}
