import { lazy, Suspense, useCallback, useEffect, useState } from 'react'
import { useLiveEvent } from '../../utils/live'
import { Link, NavLink, Navigate, useParams } from 'react-router-dom'
import { Sparkles, Activity as ActivityIcon, Archive, BarChart3, Construction, Building2, Megaphone, ArrowLeft, BellRing, Bot, ChevronDown, Cpu, FileSearch, Gauge, HeartPulse, Mail, MailCheck, Menu, ScrollText, ShieldAlert, ShieldHalf, SlidersHorizontal, Smartphone, ToggleLeft, Users as UsersIcon, X, UserCheck, BrainCircuit, KeyRound, Hospital, Cloud, Puzzle, CreditCard } from 'lucide-react'
import Avatar from '../../components/Avatar'
import { LogoMark } from '../../components/Logo'
import { Skeleton } from '../../components/ui'
import { useAuth } from '../../context/AuthContext'
import { isSuperAdmin, roleLabel } from '../../utils/roles'
import api, { adminApi } from '../../utils/api'
import { holdFixedSize } from '../../utils/display'

const Users = lazy(() => import('../Users'))
const AuditLog = lazy(() => import('../AuditLog'))
const Activity = lazy(() => import('./Activity'))
const Alerts = lazy(() => import('./Alerts'))
const System = lazy(() => import('./System'))
const MailSettings = lazy(() => import('./MailSettings'))
const EmailLog = lazy(() => import('./EmailLog'))
const Security = lazy(() => import('./SecurityOverview'))
const Policy = lazy(() => import('./Policy'))
const Features = lazy(() => import('./Features'))
const RoleRequests = lazy(() => import('./RoleRequests'))
const AiModels = lazy(() => import('./AiModels'))
const Plugins = lazy(() => import('./Plugins'))
const GoogleSignin = lazy(() => import('./GoogleSignin'))
const Phones = lazy(() => import('./Phones'))
const Backups = lazy(() => import('./Backups'))
const Logs = lazy(() => import('./Logs'))
const Analyses = lazy(() => import('./Analyses'))
const RateLimits = lazy(() => import('./RateLimits'))
const LocalAI = lazy(() => import('./LocalAI'))
const Monitoring = lazy(() => import('./Monitoring'))
const PushSettings = lazy(() => import('./PushSettings'))
const Clinics = lazy(() => import('./Clinics'))
const HospitalLink = lazy(() => import('./HospitalLink'))
const CloudServer = lazy(() => import('./CloudServer'))
const Overview = lazy(() => import('./Overview'))
const Usage = lazy(() => import('./Usage'))
const Maintenance = lazy(() => import('./Maintenance'))
const Announce = lazy(() => import('./Announce'))
const NewFeatures = lazy(() => import('./NewFeatures'))
const Payments = lazy(() => import('./Payments'))

// [key, label, icon, component, super-admin only, subtitle]
const GROUPS = [
  ['Overview', [
    ['home', 'Overview', Gauge, Overview, false, 'Everything that needs attention, at a glance.'],
    ['new-features', 'New features (10.0)', Sparkles, NewFeatures, false, 'Face check, product checker, 3D scan and payments: what they do, who can use them, latest use.'],
    ['maintenance', 'Shut down / maintenance', Construction, Maintenance, false, 'Close the phone app (or all apps) with an under-construction screen.'],
    ['payments', 'Payments (Razorpay)', CreditCard, Payments, true, 'Set up Razorpay or Stripe step by step, test the keys and switch payments on.'],
    ['usage', 'Usage', BarChart3, Usage, false, 'Analyses per day, active people, speed and phones in use.'],
    ['activity', 'Sign-in activity', ActivityIcon, Activity, false, 'Who signed in and out, when and from where, and who is online now.'],
    ['monitoring', 'Monitoring', HeartPulse, Monitoring, false, 'Health checks, errors, speed and alerts.'],
    ['system', 'System', Cpu, System, true, 'Version, model, runtime, disk and background jobs.'],
  ]],
  ['People & data', [
    ['users', 'Users', UsersIcon, Users, false, 'Add, edit, disable, delete and reset accounts.'],
    ['announce', 'Send an alert', Megaphone, Announce, false, 'Tell everyone, patients, doctors or chosen people (bell and phone).'],
    ['requests', 'Account requests', UserCheck, RoleRequests, true, 'Approve or reject clinician and researcher accounts.'],
    ['phones', 'Phones & connections', Smartphone, Phones, false, 'Approve new phones, see connected phones, go live for phones.'],
    ['cloud', 'Cloud server', Cloud, CloudServer, true, 'Run on an always-on server and move the clinic there.'],
    ['analyses', 'Patients & analyses', FileSearch, Analyses, false, 'Every analysis in the workspace, with search and CSV export.'],
    ['clinics', 'Clinics', Building2, Clinics, false, 'Several clinics on one server, each seeing only its own patients.'],
    ['hospital', 'Hospital link', Hospital, HospitalLink, true, 'Send results to the hospital record system (HL7 v2 or FHIR).'],
  ]],
  ['E-mail', [
    ['mail', 'Mail server', Mail, MailSettings, false, 'Outgoing e-mail for verification, password resets, codes and alerts.'],
    ['alerts', 'Alerts', BellRing, Alerts, true, 'E-mails to you about new accounts, lockouts and sign-ins.'],
    ['email-log', 'E-mail log', MailCheck, EmailLog, false, 'Every e-mail sent, with automatic retries.'],
    ['push', 'Push notifications', Smartphone, PushSettings, true, 'Phone notifications when the app is closed (Firebase).'],
  ]],
  ['Security', [
    ['security', 'Security overview', ShieldAlert, Security, false, 'Failed sign-ins, locked accounts and all signed-in devices.'],
    ['audit', 'Audit log', ScrollText, AuditLog, false, 'Every security event and every access to patient data.'],
    ['policy', 'Policies', SlidersHorizontal, Policy, true, 'Two-step verification, passwords, sign-up domains, timeout.'],
    ['google-signin', 'Sign in with Google', KeyRound, GoogleSignin, true, 'Google accounts on the computer and in the phone app.'],
    ['features', 'Features per role', ToggleLeft, Features, true, 'Turn features on or off for each role.'],
    ['rate-limits', 'Rate limits', Gauge, RateLimits, true, 'Requests refused for coming too fast.'],
  ]],
  ['Maintenance', [
    ['backups', 'Backups', Archive, Backups, true, 'Encrypted database backups: create, download, restore.'],
    ['ai-models', 'AI models', BrainCircuit, AiModels, true, 'Every model, switches, and extra models added from a Hugging Face link.'],
    ['plugins', 'Model plugins', Puzzle, Plugins, true, 'Add an ONNX image model without rebuilding the app.'],
    ['local-ai', 'Local AI', Bot, LocalAI, true, 'Optional Ollama models on this computer.'],
    ['logs', 'Server log', ScrollText, Logs, true, 'Recent server messages.'],
  ]],
]

/** The admin panel: a separate area with its own navigation (not part of the clinical workspace). */
export default function AdminConsole() {
  const { user } = useAuth()
  const { tab } = useParams()
  const [open, setOpen] = useState(false)
  useEffect(() => { holdFixedSize(true); return () => holdFixedSize(false) }, [])   // one fixed size, no zoom
  const [find, setFind] = useState('')
  const [blocked, setBlocked] = useState(false)
  useEffect(() => { adminApi.ping().catch((e) => { if (e?.response?.data?.error?.code === 'admin_network') setBlocked(true) }) }, [])
  const groups = GROUPS.map(([g, items]) => [g, items.filter((i) => !i[4] || isSuperAdmin(user))]).filter(([, i]) => i.length)
  const all = groups.flatMap(([, i]) => i)
  const current = all.find((i) => i[0] === tab)
  // menu groups fold, so the menu fits the window without scrolling; the open page's group is open
  const groupOf = (k) => groups.find(([, items]) => items.some((i) => i[0] === k))?.[0] || null
  const [openG, setOpenG] = useState(() => groupOf(tab))
  useEffect(() => { setOpenG(groupOf(tab)) }, [tab]) // eslint-disable-line react-hooks/exhaustive-deps
  // how many account requests and phones are waiting (badges in the menu), kept up to date live
  const [waiting, setWaiting] = useState({})
  const countWaiting = useCallback(() => {
    const sup = isSuperAdmin(user)
    Promise.all([sup ? api.get('/admin/role-requests').then((r) => r.data.length).catch(() => 0) : 0,
      api.get('/admin/phones').then((r) => r.data.pending.length).catch(() => 0)])
      .then(([requests, phones]) => setWaiting({ requests, phones }))
  }, [user])
  useEffect(() => { countWaiting(); const t = setInterval(countWaiting, 60000); return () => clearInterval(t) }, [countWaiting, tab])
  useLiveEvent(['role.request', 'device.request', 'live.reconnected'], () => countWaiting())
  if (blocked) {
    return (
      <div className="flex min-h-[100dvh] items-center justify-center bg-canvas p-6">
        <div className="max-w-md rounded-3xl bg-surface p-8 text-center shadow-pop ring-1 ring-line">
          <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300"><ShieldHalf className="h-6 w-6" /></span>
          <h1 className="mt-4 text-2xl font-bold text-ink">Admin panel is locked to the clinic network</h1>
          <p className="mt-2 text-sm text-ink2">For security, the admin panel only opens on the SkinFair computer or from the clinic's network. The rest of the app works as usual.</p>
          <Link to="/" className="mt-6 inline-flex items-center gap-2 rounded-full bg-brand-600 px-5 py-2.5 text-sm font-semibold text-white"><ArrowLeft className="h-4 w-4" /> Back to the app</Link>
        </div>
      </div>
    )
  }
  if (!current) return <Navigate to={`/admin/${all[0][0]}`} replace />
  const [, label, Icon, Comp, , subtitle] = current

  const nav = (
    <nav className="admin-nav flex h-full flex-col gap-3 overflow-y-auto px-4 py-4" aria-label="Admin panel">
      <div className="flex items-center gap-3 px-2">
        <LogoMark className="h-9 w-9" light />
        <div className="min-w-0 flex-1"><p className="text-[17px] font-bold leading-tight text-white">SkinFair</p><p className="text-xs font-semibold uppercase tracking-wider text-brand-200">Admin panel</p></div>
        <Link to="/" title="Back to SkinFair" aria-label="Back to SkinFair" className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/10 text-white hover:bg-white/20"><ArrowLeft className="h-4 w-4" /></Link>
      </div>
      <label className="relative block px-1">
        <span className="sr-only">Find a section</span>
        <input value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find a section…" data-testid="admin-find"
          className="w-full rounded-xl border-0 bg-white/10 px-3 py-2 text-sm text-white placeholder:text-white/45 focus:bg-white/15 focus:outline-none focus:ring-2 focus:ring-brand-300/60" />
      </label>
      {groups.map(([g, all_]) => [g, all_.filter(([, l, , , , sub]) => !find || `${l} ${sub || ''}`.toLowerCase().includes(find.toLowerCase()))]).filter(([, items]) => items.length).map(([g, items]) => (
        <div key={g}>
          <button type="button" onClick={() => setOpenG(openG === g ? null : g)} aria-expanded={!!find || openG === g}
            className="admin-group flex w-full items-center gap-2 rounded-lg px-3 py-1 text-left text-[10.5px] font-bold uppercase tracking-wider text-white/50 hover:text-white">
            <span className="flex-1">{g}</span>
            {openG !== g && !find && items.reduce((n, [k]) => n + (waiting[k] || 0), 0) > 0 && <span className="h-1.5 w-1.5 rounded-full bg-ember" />}
            <ChevronDown className={`h-3.5 w-3.5 transition-transform ${find || openG === g ? 'rotate-180' : ''}`} />
          </button>
          {(find || openG === g) && items.map(([k, l, I]) => (
            <NavLink key={k} to={`/admin/${k}`} onClick={() => setOpen(false)}
              className={({ isActive }) => `flex items-center gap-2.5 rounded-xl px-3 py-[5px] text-[13.5px] font-semibold transition ${isActive ? 'bg-white text-[#0f2a1c] shadow dark:bg-white/15 dark:text-white dark:shadow-none' : 'text-white/75 hover:bg-white/10 hover:text-white'}`}>
              <I className="h-[18px] w-[18px]" /><span className="flex-1">{l}</span>
              {waiting[k] > 0 && <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-amber-400 px-1.5 text-[11px] font-extrabold text-[#0f2a1c]">{waiting[k]}</span>}
            </NavLink>
          ))}
        </div>
      ))}
      <div className="mt-auto space-y-2 pt-1">
        <Link to="/" className="flex items-center justify-center gap-2 rounded-xl bg-white/10 px-3 py-2 text-sm font-semibold text-white hover:bg-white/20"><ArrowLeft className="h-4 w-4" /> Back to the app</Link>
        <div className="flex items-center gap-3 px-1"><Avatar name={user?.full_name} src={user?.avatar_url} size="h-10 w-10" /><div className="min-w-0"><p className="truncate text-sm font-bold text-white">{user?.full_name}</p><p className="truncate text-xs text-white/55">{roleLabel(user?.role)}</p></div></div>
      </div>
    </nav>
  )

  return (
    <div className="flex h-[100dvh] overflow-hidden bg-canvas">
      <aside className="admin-aside hidden w-64 flex-none bg-[#0f2a1c] lg:block"><div className="h-full">{nav}</div></aside>
      {open && <div className="fixed inset-0 z-50 lg:hidden"><div className="absolute inset-0 bg-black/50" onClick={() => setOpen(false)} /><aside className="admin-aside absolute inset-y-0 left-0 w-72 pt-[var(--sat)] bg-[#0f2a1c]">{nav}<button onClick={() => setOpen(false)} aria-label="Close menu" className="absolute right-3 top-4 rounded-full p-2 text-white/70 hover:bg-white/10"><X className="h-5 w-5" /></button></aside></div>}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="admin-header z-30 flex flex-none items-center gap-3 border-b border-line bg-canvas/95 px-4 py-2.5 backdrop-blur sm:py-3 sm:px-[max(2rem,calc((100%_-_1240px)_/_2_+_2rem))]">
          <button onClick={() => setOpen(true)} className="icon-btn lg:hidden" aria-label="Open admin menu"><Menu className="h-5 w-5" /></button>
          <span className="hidden h-10 w-10 items-center justify-center rounded-2xl bg-accent-soft text-accent sm:flex"><Icon className="h-5 w-5" /></span>
          <div className="min-w-0">
            <p className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-accent"><ShieldHalf className="h-3.5 w-3.5" /> {isSuperAdmin(user) ? 'Super admin' : 'Admin'}</p>
            <h1 className="truncate text-xl font-bold tracking-tight text-ink sm:text-2xl">{label}</h1>
          </div>
        </header>
        <div className="app-scroll min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain">
        <main className="admin-main mx-auto w-full max-w-[1320px] space-y-2 px-4 py-4 sm:px-6 sm:py-4">
          <p className="mb-3 text-[13px] text-muted">{subtitle}</p>
          <Suspense fallback={<Skeleton className="h-80" />}><Comp embedded /></Suspense>
        </main>
        </div>
      </div>
    </div>
  )
}
