import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Eye, KeyRound, LogOut, MoreHorizontal, Search, ShieldCheck, Trash2, UserPlus, Users as UsersIcon } from 'lucide-react'
import Avatar from '../components/Avatar'
import { Badge, Button, Card, CardHeader, ErrorAlert, Modal, PageHeader, Skeleton, Switch } from '../components/ui'
import { useAuth } from '../context/AuthContext'
import { useToast } from '../context/ToastContext'
import useAsync from '../hooks/useAsync'
import { adminApi, authApi, errorMessage } from '../utils/api'
import { fmtDate, timeAgo } from '../utils/classes'
import { isSuperAdmin, roleLabel } from '../utils/roles'

function CreateUser({ open, onClose, onCreated, superAdmin }) {
  const toast = useToast()
  const [f, setF] = useState({ email: '', full_name: '', role: 'clinician', password: '', invite: true })
  const [busy, setBusy] = useState(false)
  const submit = async (e) => {
    e.preventDefault(); setBusy(true)
    try {
      const r = await adminApi.createUser({ email: f.email, full_name: f.full_name, role: f.role, ...(f.invite ? {} : { password: f.password }) })
      toast.success('User created', r.invited ? `An e-mail with a "set your password" link was sent to ${r.email}.` : r.email)
      setF({ email: '', full_name: '', role: 'clinician', password: '', invite: true }); onCreated(); onClose()
    } catch (err) { toast.error('Could not create user', errorMessage(err)) } finally { setBusy(false) }
  }
  return (
    <Modal open={open} onClose={onClose} title="Add a user">
      <form onSubmit={submit} className="space-y-4">
        <label className="block"><span className="label">Full name</span><input className="input" required minLength={2} value={f.full_name} onChange={(e) => setF({ ...f, full_name: e.target.value })} /></label>
        <label className="block"><span className="label">E-mail</span><input className="input" type="email" required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></label>
        <label className="block"><span className="label">Role</span>
          <select className="input" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}>
            {[...(superAdmin ? ['super_admin'] : []), 'admin', 'clinician', 'researcher', 'patient'].map((r) => <option key={r} value={r}>{roleLabel(r)}</option>)}
          </select></label>
        <label className="flex items-center gap-2.5 text-sm text-ink2"><input type="checkbox" className="h-4 w-4 accent-brand-600" checked={f.invite} onChange={(e) => setF({ ...f, invite: e.target.checked })} />
          E-mail them a link to set their own password</label>
        {!f.invite && <label className="block"><span className="label">Password</span><input className="input" type="text" autoComplete="new-password" required minLength={8} value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></label>}
        <div className="flex justify-end gap-2 pt-2"><Button type="button" variant="ghost" onClick={onClose}>Cancel</Button><Button type="submit" disabled={busy}><UserPlus className="h-4 w-4" /> Create</Button></div>
      </form>
    </Modal>
  )
}

function RowMenu({ u, me, onAction }) {
  const [pos, setPos] = useState(null)   // fixed position on screen: stays put, never cut off by the table
  const btn = useRef(null)
  const sa = isSuperAdmin(me)
  const items = [
    ['reset-link', 'E-mail a password reset link', KeyRound],
    ['reset-temp', 'Set a temporary password', KeyRound],
    ['sign-out', 'Sign out everywhere', LogOut],
    ...(sa && u.is_active ? [['view-as', 'View as this user (read-only)', Eye]] : []),
    ...(sa ? [['delete', 'Delete account…', Trash2]] : []),
  ]
  const toggle = () => {
    if (pos) { setPos(null); return }
    const r = btn.current.getBoundingClientRect()
    const h = items.length * 40 + 14
    const up = r.bottom + h + 8 > window.innerHeight
    setPos({ right: Math.max(8, window.innerWidth - r.right), top: up ? Math.max(8, r.top - h - 6) : r.bottom + 6 })
  }
  useEffect(() => {
    if (!pos) return undefined
    const close = () => setPos(null)
    const key = (e) => { if (e.key === 'Escape') close() }
    window.addEventListener('resize', close)
    window.addEventListener('scroll', close, true)
    window.addEventListener('keydown', key)
    return () => { window.removeEventListener('resize', close); window.removeEventListener('scroll', close, true); window.removeEventListener('keydown', key) }
  }, [pos])
  return (
    <div className="inline-block text-left">
      <button ref={btn} onClick={toggle} aria-haspopup="menu" aria-expanded={!!pos} aria-label={`Actions for ${u.full_name}`} className="rounded-full p-1.5 text-muted hover:bg-subtle hover:text-ink"><MoreHorizontal className="h-4 w-4" /></button>
      {pos && createPortal(
        <>
          <div className="fixed inset-0 z-[90]" onClick={() => setPos(null)} />
          <div role="menu" className="fixed z-[95] w-64 animate-pop rounded-2xl bg-surface p-1.5 shadow-pop ring-1 ring-line" style={{ top: pos.top, right: pos.right }}>
            {items.map(([k, l, Icon]) => (
              <button key={k} role="menuitem" onClick={() => { setPos(null); onAction(k, u) }}
                className={`flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-sm hover:bg-subtle ${k === 'delete' ? 'text-red-600 dark:text-red-400' : 'text-ink2'}`}>
                <Icon className="h-4 w-4" />{l}
              </button>
            ))}
          </div>
        </>, document.body)}
    </div>
  )
}

export default function Users({ embedded }) {
  const { user: me, setUser } = useAuth()
  const toast = useToast()
  const { data, loading, error, reload, setData } = useAsync(() => adminApi.users(), [])
  const [q, setQ] = useState('')
  const [creating, setCreating] = useState(false)
  const [del, setDel] = useState(null)
  const [confirm, setConfirm] = useState('')
  const [temp, setTemp] = useState(null)

  const update = async (u, body) => {
    try {
      const n = await adminApi.update(u.id, body)
      setData(data.map((x) => (x.id === n.id ? n : x)))
      toast.success('User updated', `${n.full_name}: ${roleLabel(n.role)}${n.is_active ? '' : ' (disabled)'}`)
    } catch (e) { toast.error('Update failed', errorMessage(e)) }
  }
  const action = async (k, u) => {
    try {
      if (k === 'reset-link') { const r = await adminApi.resetPassword(u.id, 'link'); toast.success('Reset link sent', r.message) }
      if (k === 'reset-temp' && window.confirm(`Set a temporary password for ${u.full_name}? They will be signed out everywhere.`)) {
        const r = await adminApi.resetPassword(u.id, 'temporary'); setTemp({ user: u, password: r.temporary_password })
      }
      if (k === 'sign-out') { const r = await adminApi.signOut(u.id); toast.success('Signed out', `${r.sessions_revoked} session(s) ended for ${u.full_name}.`) }
      if (k === 'view-as') { await authApi.impersonate(u.id); const m = await authApi.me(); setUser(m); window.location.assign('/') }
      if (k === 'delete') { setDel(u); setConfirm('') }
    } catch (e) { toast.error('Action failed', errorMessage(e)) }
  }
  const doDelete = async () => {
    try { await adminApi.deleteUser(del.id, confirm); toast.success('User deleted', `${del.email} was removed. Their analyses are kept.`); setDel(null); reload() } catch (e) { toast.error('Delete failed', errorMessage(e)) }
  }
  const rows = (data || []).filter((u) => `${u.full_name} ${u.email} ${u.role}`.toLowerCase().includes(q.toLowerCase()))
  const counts = (data || []).reduce((a, u) => ({ ...a, [u.role]: (a[u.role] || 0) + 1 }), {})
  const roles = [...(isSuperAdmin(me) ? ['super_admin'] : []), 'admin', 'clinician', 'researcher', 'patient']

  return (
    <div className="animate-fadein space-y-6">
      {!embedded && <PageHeader eyebrow="Administration" title="User management" subtitle="Manage who can access the workspace and what they can do." />}
      <div className="grid gap-4 sm:grid-cols-4">
        {[['Total users', data?.length], ['Admins', (counts.admin || 0) + (counts.super_admin || 0)], ['Clinicians', counts.clinician || 0], ['Researchers', counts.researcher || 0]].map(([l, v]) => (
          <Card key={l} className="p-4"><p className="text-xs text-muted">{l}</p><p className="mt-1 text-2xl font-bold tabular-nums text-ink">{v ?? '—'}</p></Card>
        ))}
      </div>
      {error && <ErrorAlert message={error} onRetry={reload} />}
      <Card>
        <CardHeader icon={UsersIcon} title="Accounts" subtitle="Role changes apply on the user's next request"
          action={<div className="flex flex-wrap gap-2"><div className="relative"><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" /><input className="input w-56 pl-9" placeholder="Search users…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
            <Button onClick={() => setCreating(true)}><UserPlus className="h-4 w-4" /> Add user</Button></div>} />
        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] text-sm">
            <thead className="bg-subtle/60 text-left text-[11px] uppercase tracking-wide text-muted">
              <tr><th className="px-5 py-2.5 font-medium">User</th><th className="px-5 py-2.5 font-medium">Role</th><th className="px-5 py-2.5 font-medium">Analyses</th><th className="px-5 py-2.5 font-medium">Last login</th><th className="px-5 py-2.5 font-medium">Security</th><th className="px-5 py-2.5 text-right font-medium">Access</th><th className="w-10" /></tr>
            </thead>
            <tbody className="divide-y divide-line">
              {loading ? [1, 2, 3].map((i) => <tr key={i}><td colSpan={7} className="px-5 py-3"><Skeleton className="h-10" /></td></tr>) : rows.map((u) => (
                <tr key={u.id} className={u.is_active ? '' : 'opacity-60'}>
                  <td className="px-5 py-3"><div className="flex items-center gap-3"><Avatar name={u.full_name} src={u.avatar_url} size="h-9 w-9" /><div><p className="font-medium text-ink">{u.full_name} {u.id === me.id && <Badge tone="accent">you</Badge>}</p><p className="text-xs text-muted">{u.email}</p></div></div></td>
                  <td className="px-5 py-3">
                    <select value={u.role} disabled={u.id === me.id} onChange={(e) => update(u, { role: e.target.value })} className="input w-36 py-1.5">
                      {(roles.includes(u.role) ? roles : [u.role, ...roles]).map((r) => <option key={r} value={r}>{roleLabel(r)}</option>)}
                    </select>
                  </td>
                  <td className="px-5 py-3 tabular-nums text-ink">{u.prediction_count}</td>
                  <td className="px-5 py-3 text-muted">{u.last_login ? timeAgo(u.last_login) : 'never'}</td>
                  <td className="px-5 py-3">
                    <div className="flex flex-wrap items-center gap-1.5" title={`Joined ${fmtDate(u.created_at)}`}>
                      {u.email_verified ? <Badge tone="green">verified</Badge>
                        : <button onClick={() => update(u, { email_verified: true })} className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-700 ring-1 ring-amber-600/20 hover:bg-amber-100 dark:bg-amber-500/10 dark:text-amber-300">unverified · verify</button>}
                      {u.totp_enabled && <Badge tone="accent">app 2FA</Badge>}
                      {u.email_2fa_enabled && <Badge tone="accent">e-mail 2FA</Badge>}
                      {(u.totp_enabled || u.email_2fa_enabled) && u.id !== me.id && (
                        <button onClick={() => window.confirm(`Reset two-step verification for ${u.full_name}? Their trusted devices are forgotten and they can set it up again.`) && update(u, { reset_2fa: true })}
                          className="text-[11px] font-semibold text-accent hover:underline">reset 2FA</button>)}
                      {u.locked && <button onClick={() => update(u, { unlock: true })} className="rounded-full bg-red-50 px-2 py-0.5 text-[11px] font-semibold text-red-700 ring-1 ring-red-600/20 hover:bg-red-100 dark:bg-red-500/10 dark:text-red-300">locked · unlock</button>}
                    </div>
                  </td>
                  <td className="px-5 py-3 text-right"><Switch checked={u.is_active} disabled={u.id === me.id} label={`Access for ${u.full_name}`} onChange={(v) => update(u, { is_active: v })} /></td>
                  <td className="pr-3">{u.id !== me.id && <RowMenu u={u} me={me} onAction={action} />}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      <p className="flex items-center gap-2 text-xs text-muted"><ShieldCheck className="h-3.5 w-3.5" /> Admins see every user&apos;s analyses; clinicians and researchers only see their own. Every change here is written to the audit log.</p>

      <CreateUser open={creating} onClose={() => setCreating(false)} onCreated={reload} superAdmin={isSuperAdmin(me)} />
      <Modal open={!!del} onClose={() => setDel(null)} title="Delete account"
        footer={<><Button variant="ghost" onClick={() => setDel(null)}>Cancel</Button><Button variant="danger" disabled={confirm.trim().toLowerCase() !== del?.email} onClick={doDelete}><Trash2 className="h-4 w-4" /> Delete permanently</Button></>}>
        <p className="text-sm text-ink2">This removes <b>{del?.full_name}</b>&apos;s account, sessions and devices. Their {del?.prediction_count} analyses are <b>kept</b> as patient records. This cannot be undone.</p>
        <label className="mt-4 block"><span className="label">Type <b>{del?.email}</b> to confirm</span><input className="input" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoFocus /></label>
      </Modal>
      <Modal open={!!temp} onClose={() => setTemp(null)} title="Temporary password" footer={<Button onClick={() => setTemp(null)}>Done</Button>}>
        <p className="text-sm text-ink2">Give this password to <b>{temp?.user.full_name}</b> over a safe channel. It is shown only once. Ask them to change it in Settings → Security.</p>
        <code className="mt-4 block select-all rounded-xl bg-subtle px-3 py-2 text-center font-mono text-lg text-ink">{temp?.password}</code>
      </Modal>
    </div>
  )
}
