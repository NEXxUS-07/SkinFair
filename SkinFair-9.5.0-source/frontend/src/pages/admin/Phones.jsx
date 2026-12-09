import { useEffect, useState } from 'react'
import { Check, Globe2, KeyRound, PhoneOff, ShieldCheck, Smartphone, X } from 'lucide-react'
import Avatar from '../../components/Avatar'
import { Button, ErrorAlert, Skeleton, Switch } from '../../components/ui'
import { useToast } from '../../context/ToastContext'
import api, { errorMessage } from '../../utils/api'
import { desktop, isDesktop } from '../../utils/desktop'
import { useLiveEvent } from '../../utils/live'
import { playTone } from '../../utils/sound'
import AppUpdateCard from './AppUpdateCard'

const ago = (d) => {
  const s = (Date.now() - new Date(d).getTime()) / 1000
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)} min ago`
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`
  return new Date(d).toLocaleDateString()
}

function Person({ p, children }) {
  return (
    <li className="flex items-center gap-3 rounded-2xl p-3 ring-1 ring-line">
      <Avatar name={p.user?.name} src={p.user?.avatar_url} size="h-11 w-11" />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-bold text-ink">{p.user?.name} <span className="font-medium capitalize text-muted">· {p.user?.role?.replace('_', ' ')}</span></p>
        <p className="truncate text-xs text-muted">{p.user?.email}</p>
        <p className="mt-0.5 flex items-center gap-1 truncate text-[11px] text-muted"><Smartphone className="h-3 w-3" /> {p.device} · {p.ip || '—'} · {ago(p.last_used_at || p.created_at)}</p>
      </div>
      <div className="flex flex-none gap-1.5">{children}</div>
    </li>
  )
}

/** Admin: phones waiting for approval and phones connected; how phones reach this clinic. Fits one screen. */
export default function Phones() {
  const toast = useToast()
  const [d, setD] = useState(null)
  const [err, setErr] = useState('')
  const [desk, setDesk] = useState(null)
  const load = () => api.get('/admin/phones').then((r) => { setD(r.data); setErr('') }).catch((e) => setErr(errorMessage(e)))
  useEffect(() => { load(); if (isDesktop) desktop.getSettings().then(setDesk).catch(() => {}) }, [])
  useLiveEvent(['device.request'], () => { playTone('important'); load() })
  const decide = async (p, accept) => {
    try { await api.post(`/admin/phones/${p.id}`, { accept }); toast.success(accept ? 'Phone approved' : 'Phone rejected', p.user?.name); load() }
    catch (e) { toast.error('Not saved', errorMessage(e)) }
  }
  const disconnect = async (p) => {
    if (!window.confirm(`Disconnect ${p.user?.name}'s phone? They will need to sign in (and be approved) again.`)) return
    try { await api.post(`/admin/phones/${p.id}/disconnect`); toast.success('Disconnected'); load() } catch (e) { toast.error('Not done', errorMessage(e)) }
  }
  const [pair, setPair] = useState('')
  const doPair = async (e) => {
    e.preventDefault()
    try { const r = (await api.post('/admin/phones/pair', { code: pair })).data; toast.success('Phone paired', `${r.user || 'The phone'} can use SkinFair now.`); setPair(''); load() }
    catch (e2) { toast.error('Not paired', errorMessage(e2)) }
  }
  const setRule = async (v) => {
    try { await api.put('/admin/phones/settings', { enabled: v }); toast.success(v ? 'New phones need approval' : 'New phones connect straight away'); load() }
    catch (e) { toast.error('Not saved', errorMessage(e)) }
  }
  const goLive = async (v) => {
    const r = await desktop.setSettings({ publicApp: v, ...(v ? { remote: { enabled: true } } : {}) })
    if (!r.ok) return toast.error('Not saved', r.error)
    setDesk(r.settings); toast.success(v ? 'Phones find this clinic by themselves' : 'Go live switched off', r.relaunch ? 'The app restarts now.' : undefined)
  }
  if (err) return <ErrorAlert message={err} onRetry={load} />
  if (!d) return <Skeleton className="h-96" />
  return (
    <div className="grid gap-4 lg:h-[calc(100dvh-200px)] lg:min-h-[520px] lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:grid-rows-[auto_minmax(0,1fr)]">
      <div className="flex flex-wrap items-center gap-x-8 gap-y-3 rounded-3xl bg-surface p-5 shadow-card ring-1 ring-black/[.04] lg:col-span-2">
        <AppUpdateCard />
        <div className="flex min-w-[260px] flex-1 items-center gap-3">
          <span className="flex h-11 w-11 flex-none items-center justify-center rounded-2xl bg-accent-soft text-accent"><ShieldCheck className="h-5 w-5" /></span>
          <div className="min-w-0 flex-1"><p className="text-sm font-bold text-ink">Approve new phones</p><p className="text-xs text-muted">A phone signing in for the first time waits until you approve it. Admins are never held.</p></div>
          <Switch checked={d.enabled} onChange={setRule} disabled={!d.can_change} label="Approve new phones" />
        </div>
        {isDesktop && desk && (
          <div className="flex min-w-[260px] flex-1 items-center gap-3">
            <span className="flex h-11 w-11 flex-none items-center justify-center rounded-2xl bg-sky-500/12 text-sky-600 dark:text-sky-300"><Globe2 className="h-5 w-5" /></span>
            <div className="min-w-0 flex-1"><p className="text-sm font-bold text-ink">Go live for phones</p><p className="truncate text-xs text-muted">{desk.publicApp ? (desk.remote?.url ? `Live at ${desk.remote.url.replace('https://', '')}` : 'Starting the internet link…') : 'Phones need the QR code or the address.'}</p></div>
            <Switch checked={!!desk.publicApp} onChange={goLive} label="Go live for phones" />
          </div>
        )}
      </div>
      <section className="flex min-h-[260px] flex-col rounded-3xl bg-surface shadow-card ring-1 ring-black/[.04] lg:min-h-0">
        <header className="flex flex-none items-center justify-between border-b border-line px-5 py-4">
          <p className="text-base font-bold text-ink">Waiting for approval</p>
          <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${d.pending.length ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300' : 'bg-subtle text-muted'}`}>{d.pending.length}</span>
        </header>
        <form onSubmit={doPair} className="flex flex-none items-center gap-2 border-b border-line px-4 py-3">
          <KeyRound className="h-4 w-4 flex-none text-accent" />
          <input value={pair} onChange={(e) => setPair(e.target.value.replace(/[^0-9 ]/g, '').slice(0, 7))} inputMode="numeric" placeholder="Pair a phone: type the 6-digit code it shows"
            className="min-w-0 flex-1 rounded-xl border border-line bg-subtle/50 px-3 py-2 font-mono text-sm tracking-widest text-ink outline-none focus:border-accent" aria-label="Pairing code" />
          <Button size="sm" type="submit" disabled={pair.replace(/\D/g, '').length !== 6}>Pair</Button>
        </form>
        <ul className="min-h-0 flex-1 space-y-2 overflow-y-auto overscroll-contain p-4">
          {d.pending.length === 0 && <li className="py-10 text-center text-sm text-muted"><Smartphone className="mx-auto mb-2 h-7 w-7" />No phone is waiting. You get a notification with a sound when one asks.</li>}
          {d.pending.map((p) => (
            <Person key={p.id} p={p}>
              <Button size="sm" variant="secondary" onClick={() => decide(p, false)} aria-label="Reject"><X className="h-4 w-4" /></Button>
              <Button size="sm" onClick={() => decide(p, true)}><Check className="h-4 w-4" /> Approve</Button>
            </Person>
          ))}
        </ul>
      </section>
      <section className="flex min-h-[260px] flex-col rounded-3xl bg-surface shadow-card ring-1 ring-black/[.04] lg:min-h-0">
        <header className="flex flex-none items-center justify-between border-b border-line px-5 py-4">
          <p className="text-base font-bold text-ink">Connected phones</p>
          <span className="rounded-full bg-subtle px-2.5 py-0.5 text-xs font-bold text-muted">{d.connected.length}</span>
        </header>
        <ul className="min-h-0 flex-1 space-y-2 overflow-y-auto overscroll-contain p-4">
          {d.connected.length === 0 && <li className="py-10 text-center text-sm text-muted">No phone has connected yet.</li>}
          {d.connected.map((p) => (
            <Person key={p.id} p={p}>
              <Button size="sm" variant="secondary" onClick={() => disconnect(p)} aria-label="Disconnect"><PhoneOff className="h-4 w-4" /></Button>
            </Person>
          ))}
        </ul>
      </section>
    </div>
  )
}
