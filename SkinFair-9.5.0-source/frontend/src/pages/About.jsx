import { Link } from 'react-router-dom'
import BackButton from '../components/BackButton'
import { Activity, Bell, Camera, CheckCircle2, Download, Globe2, HeartPulse, Lock, Map, MessageSquare, Monitor, ScanSearch, ShieldCheck, Smartphone, Stethoscope, Users } from 'lucide-react'
import { LogoMark } from '../components/Logo'

const FEATURES = [
  [ScanSearch, 'AI skin-lesion analysis', 'Seven diagnoses from a photo in seconds: an ensemble of up to four models (incl. PanDerm), with heat maps showing where the AI looked, and an honest "not sure" when the photo is unusual.'],
  [Activity, 'Change tracking', 'Photos of the same spot are compared automatically: size, colour, border and shape. You are alerted when a spot changes, plus the ABCDE warning signs.'],
  [Camera, 'Live and phone camera', 'Live analysis with coaching for a sharp photo. Your phone can act as the camera for the computer, streaming smooth live video.'],
  [Stethoscope, 'Doctor workflow', 'Review queue, drawing on photos, verified reports with QR codes, referral letters, second-opinion assignment and fairness checks per skin tone.'],
  [MessageSquare, 'Care team', 'Patients ask for check-ups from a result; doctors book them in person, by phone or by private video call; secure chat with photos.'],
  [Map, 'Find care', '3D map of dermatologists, clinics, hospitals and pharmacies nearby, with opening hours, directions, the UV index and an emergency button.'],
  [Lock, 'Security', 'Two-step sign-in, passkeys, alerts for sign-ins from a new country, encrypted backups (also to Google Drive), audit log, data retention and separate clinics.'],
  [Globe2, 'Standards', 'Results export as FHIR R4 with SNOMED CT codes for hospital systems; patients can download all their data.'],
]
const NUMBERS = [['86.5%', 'accuracy on held-out HAM10000 test photos (with PanDerm)'], ['77.2%', 'balanced accuracy, all 7 classes equally weighted (with PanDerm)'], ['0.97', 'macro AUC'], ['~3 s', 'from start to ready']]

/** Public "About SkinFair" page: what it does, screenshots and downloads. */
export default function About() {
  return (
    <div className="min-h-screen bg-canvas text-ink">
      <header className="mx-auto flex max-w-6xl items-center justify-between px-5 py-5">
        <div className="flex items-center gap-2.5"><BackButton to={undefined} /><LogoMark className="h-9 w-9" /><span className="text-lg font-extrabold">SkinFair</span></div>
        <div className="flex gap-2">
          <a href="#download" className="rounded-full px-4 py-2 text-sm font-semibold text-ink2 ring-1 ring-line hover:bg-subtle">Download</a>
          <Link to="/login" className="rounded-full bg-brand-600 px-4 py-2 text-sm font-semibold text-white">Sign in</Link>
        </div>
      </header>
      <section className="mx-auto grid max-w-6xl items-center gap-10 px-5 py-10 lg:grid-cols-2 lg:py-16">
        <div>
          <p className="text-sm font-bold uppercase tracking-wider text-accent">Fair, explainable skin checks</p>
          <h1 className="mt-3 text-4xl font-extrabold leading-tight tracking-tight sm:text-6xl">Check a skin spot in seconds. Track it for years.</h1>
          <p className="mt-5 max-w-xl text-lg text-ink2">SkinFair analyses photos of skin lesions, explains its answer, tracks changes over time and connects patients with doctors on desktop, phone and the web. It is built for fairness across skin tones and runs fully on your own computer.</p>
          <div className="mt-7 flex flex-wrap gap-3">
            <Link to="/login" className="inline-flex items-center gap-2 rounded-full bg-brand-600 px-6 py-3 font-bold text-white shadow-glow"><ScanSearch className="h-5 w-5" /> Open the app</Link>
            <a href="#download" className="inline-flex items-center gap-2 rounded-full px-6 py-3 font-bold ring-1 ring-line hover:bg-subtle"><Download className="h-5 w-5" /> Get it</a>
          </div>
          <p className="mt-4 text-xs text-muted">Decision support for clinicians and patients, not a diagnosis. Always see a doctor about a worrying spot.</p>
        </div>
        <div className="relative">
          <img src="/showcase/dashboard.jpg" alt="SkinFair dashboard with the 3D body" className="w-full rounded-3xl shadow-pop ring-1 ring-line" />
          <img src="/showcase/phone.jpg" alt="SkinFair on a phone" className="absolute -bottom-8 -left-4 hidden w-36 rounded-[22px] shadow-pop ring-4 ring-surface sm:block" />
        </div>
      </section>
      <section className="mx-auto mt-6 grid max-w-6xl grid-cols-2 gap-4 px-5 md:grid-cols-4">
        {NUMBERS.map(([n, l]) => <div key={l} className="rounded-3xl bg-surface p-5 shadow-card ring-1 ring-line"><p className="text-3xl font-extrabold text-accent">{n}</p><p className="mt-1 text-sm text-muted">{l}</p></div>)}
      </section>
      <section className="mx-auto max-w-6xl px-5 py-14">
        <h2 className="text-3xl font-extrabold tracking-tight">Everything a skin clinic needs</h2>
        <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {FEATURES.map(([I, t, d]) => (
            <div key={t} className="rounded-3xl bg-surface p-5 shadow-card ring-1 ring-line">
              <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-accent-soft text-accent"><I className="h-5 w-5" /></span>
              <h3 className="mt-3 font-bold">{t}</h3><p className="mt-1 text-sm text-muted">{d}</p>
            </div>
          ))}
        </div>
      </section>
      <section className="mx-auto grid max-w-6xl gap-4 px-5 md:grid-cols-3">
        {[['/showcase/body.jpg', 'Where it is on the body'], ['/showcase/map.jpg', 'Find care on a 3D map'], ['/showcase/referral.jpg', 'One-page referral letter']].map(([src, cap]) => (
          <figure key={src} className="overflow-hidden rounded-3xl bg-surface shadow-card ring-1 ring-line"><img src={src} alt={cap} className="h-56 w-full object-cover object-top" /><figcaption className="p-4 text-sm font-semibold">{cap}</figcaption></figure>
        ))}
      </section>
      <section id="download" className="mx-auto max-w-6xl px-5 py-14">
        <h2 className="text-3xl font-extrabold tracking-tight">Get SkinFair</h2>
        <div className="mt-6 grid gap-4 md:grid-cols-3">
          {[[Monitor, 'Desktop (Linux, Windows, macOS)', 'The full app with the AI built in, working offline. One-click update from the file you download.', '#download'],
            [Smartphone, 'Android app', 'Scan the QR code in the desktop app, or download it from this server.', '/get-app'],
            [Globe2, 'Web', 'Open this server in any browser and sign in. Install it as an app from the browser menu.', '/login']].map(([I, t, d, href]) => (
            <a key={t} href={href} className="group rounded-3xl bg-surface p-6 shadow-card ring-1 ring-line transition hover:-translate-y-0.5 hover:shadow-pop">
              <I className="h-7 w-7 text-accent" /><h3 className="mt-3 text-lg font-bold">{t}</h3><p className="mt-1 text-sm text-muted">{d}</p>
              <p className="mt-3 text-sm font-bold text-accent">Open →</p>
            </a>
          ))}
        </div>
        <ul className="mt-8 grid gap-2 text-sm text-ink2 sm:grid-cols-2">
          {['Runs on your own computer: photos never leave it unless you choose', 'Fairness checked on dark and light skin (Fitzpatrick17k, ITA)', 'Two-step sign-in, passkeys and encrypted backups', 'Open standards: FHIR R4 export, CSV, PDF'].map((x) => (
            <li key={x} className="flex items-start gap-2"><CheckCircle2 className="mt-0.5 h-4 w-4 flex-none text-accent" />{x}</li>
          ))}
        </ul>
      </section>
      <footer className="border-t border-line py-6 text-center text-xs text-muted">
        <p className="inline-flex items-center gap-2"><HeartPulse className="h-3.5 w-3.5" /> SkinFair · trained on HAM10000 (Tschandl et al. 2018) · <ShieldCheck className="h-3.5 w-3.5" /> decision support, not a diagnosis · <Bell className="h-3.5 w-3.5" /> <Users className="h-3.5 w-3.5" /></p>
      </footer>
    </div>
  )
}
