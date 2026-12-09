import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, Sparkles, Archive, Download, FolderSync, Loader2, Lock, Plus, RotateCcw, Trash2, Upload } from 'lucide-react'
import { Badge, Button, Card, CardHeader, EmptyState, ErrorAlert, Modal, Skeleton } from '../../components/ui'
import { useToast } from '../../context/ToastContext'
import useAsync from '../../hooks/useAsync'
import { adminApi, download, errorMessage } from '../../utils/api'
import { fmtDate } from '../../utils/classes'
import { bytes } from './System'
import { DriveCard, RetentionCard } from './DataCare'

/** Showcase data: fill the app with marked sample work for a demo, and remove it again. */
function ShowcaseData() {
  const toast = useToast()
  const { data, reload } = useAsync(() => adminApi.demoStatus().catch(() => null), [])
  const [busy, setBusy] = useState(false)
  const [login, setLogin] = useState(null)
  if (!data) return null
  const load = async () => {
    setBusy(true)
    try { const r = await adminApi.demoLoad(); setLogin(r); toast.success('Showcase data loaded', `${r.analyses} analyses for ${r.patients} sample patients`); reload() } catch (e) { toast.error('Could not load', errorMessage(e)) } finally { setBusy(false) }
  }
  const remove = async () => {
    setBusy(true)
    try { const r = await adminApi.demoRemove(); toast.success('Showcase data removed', `${r.removed_analyses} analyses`); setLogin(null); reload() } catch (e) { toast.error('Could not remove', errorMessage(e)) } finally { setBusy(false) }
  }
  return (
    <Card>
      <CardHeader icon={Sparkles} title="Showcase data" subtitle="For demos: sample patients (DEMO-001 …) with analyses over months, change alerts, doctor reviews, a booked video check-up and a conversation. Uses public HAM10000 images and the real AI. Your own data is never touched."
        action={data.loaded
          ? <Button variant="secondary" onClick={remove} disabled={busy}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />} Remove showcase data</Button>
          : <Button onClick={load} disabled={busy}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />} {busy ? 'Analysing sample photos…' : 'Load showcase data'}</Button>} />
      {login?.patient_password && (
        <p className="m-5 rounded-2xl bg-accent-soft p-4 text-sm text-ink">Sign in as the sample patient (shown once): <b className="font-mono">{login.patient_email}</b> / <b className="font-mono">{login.patient_password}</b></p>
      )}
    </Card>
  )
}

export default function Backups() {
  const toast = useToast()
  const { data, loading, error, reload } = useAsync(() => adminApi.backups(), [])
  const [busy, setBusy] = useState('')
  const [restore, setRestore] = useState(null) // {name} | {file}
  const [typed, setTyped] = useState('')
  const [wipe, setWipe] = useState(false)
  const [wipeText, setWipeText] = useState('')
  const [records, setRecords] = useState(false)
  const [recText, setRecText] = useState('')
  const doRecords = async () => {
    setBusy('records')
    try { const r = await adminApi.deletePatientRecords(); toast.success(r.message, r.safety_backup ? `Safety backup: ${r.safety_backup}` : undefined); setRecords(false); reload() } catch (e) { toast.error('Could not delete the records', errorMessage(e)) } finally { setBusy('') }
  }
  const doWipe = async () => {
    setBusy('wipe')
    try { const r = await adminApi.factoryReset(); toast.success('Everything was deleted', r.safety_backup ? `Safety backup: ${r.safety_backup}` : undefined); setTimeout(() => window.location.assign('/login'), 1200) } catch (e) { toast.error('Reset failed', errorMessage(e)); setBusy('') }
  }
  const fileRef = useRef(null)
  const create = async () => {
    setBusy('create')
    try { const b = await adminApi.createBackup(); toast.success('Backup created', `${b.name} (${bytes(b.bytes)})`); reload() } catch (e) { toast.error('Backup failed', errorMessage(e)) } finally { setBusy('') }
  }
  const dl = async (name) => {
    setBusy(name)
    try { download(await adminApi.backupBlob(name), name) } catch (e) { toast.error('Download failed', errorMessage(e)) } finally { setBusy('') }
  }
  const doRestore = async () => {
    setBusy('restore')
    try {
      const r = restore.file ? await adminApi.restoreUpload(restore.file) : await adminApi.restoreBackup(restore.name)
      toast.success('Database restored', `Safety copy: ${r.safety_backup}`)
      setTimeout(() => window.location.assign('/login'), 1500)
    } catch (e) { toast.error('Restore failed', errorMessage(e)); setBusy('') }
  }
  if (loading) return <Skeleton className="h-72" />
  if (error) return <ErrorAlert message={error} onRetry={reload} />
  return (
    <>
      <ShowcaseData />
      <DriveCard />
      <RetentionCard />
      <Card>
        <CardHeader icon={Archive} title="Database backups" subtitle={`Encrypted with this installation's secret key · a backup runs every night · the last ${data.keep} are kept`}
          action={data.supported && <div className="flex gap-2">
            <input ref={fileRef} type="file" accept=".enc,.db" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) { setRestore({ file: f }); setTyped('') } e.target.value = '' }} />
            <Button variant="secondary" onClick={() => fileRef.current?.click()}><Upload className="h-4 w-4" /> Restore from file</Button>
            <Button onClick={create} disabled={busy === 'create'}>{busy === 'create' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />} Back up now</Button></div>} />
        {!data.supported ? <p className="p-5 text-sm text-muted">This server uses PostgreSQL. Use your database provider&apos;s backups or pg_dump.</p>
          : data.items.length === 0 ? <EmptyState icon={Archive} title="No backups yet" text="Create the first one now." /> : (
            <ul className="divide-y divide-line text-sm">
              {data.items.map((b) => (
                <li key={b.name} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
                  <div className="min-w-0">
                    <p className="flex items-center gap-2 font-mono text-xs text-ink">{b.encrypted && <Lock className="h-3.5 w-3.5 text-accent" />}{b.name}</p>
                    <p className="text-xs text-muted">{fmtDate(b.created_at)} · {bytes(b.bytes)} {b.kind !== 'regular' && <Badge tone="amber" className="ml-1">{b.kind}</Badge>}</p>
                  </div>
                  <div className="flex gap-2">
                    <Button size="sm" variant="secondary" onClick={() => dl(b.name)} disabled={busy === b.name}><Download className="h-3.5 w-3.5" /> Download</Button>
                    <Button size="sm" variant="ghost" onClick={() => { setRestore({ name: b.name }); setTyped('') }}><RotateCcw className="h-3.5 w-3.5" /> Restore</Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
      </Card>
      <CopyFolder onRestored={() => setTimeout(() => window.location.assign('/login'), 1200)} />
      <Card className="mt-6 ring-amber-200 dark:ring-amber-900/50">
        <CardHeader icon={Trash2} title="Delete all patient records" subtitle="Removes every analysis: photos, results, heat maps, reviews, share links and reminders. Accounts and settings stay." />
        <div className="flex flex-wrap items-center justify-between gap-3 p-5">
          <p className="max-w-xl text-sm text-ink2">Use this to start a new set of patients. A safety backup is made first, so it can be undone with Restore. Everyone stays signed in.</p>
          <Button variant="danger" onClick={() => { setRecords(true); setRecText('') }}><Trash2 className="h-4 w-4" /> Delete patient records…</Button>
        </div>
      </Card>
      <Modal open={records} onClose={() => busy !== 'records' && setRecords(false)} title="Delete all patient records?"
        footer={<><Button variant="ghost" onClick={() => setRecords(false)} disabled={busy === 'records'}>Cancel</Button>
          <Button variant="danger" disabled={recText !== 'DELETE PATIENT RECORDS' || busy === 'records'} onClick={doRecords}>{busy === 'records' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />} Delete records</Button></>}>
        <p className="text-sm text-ink2">Every analysis of every user is deleted, with its photo, heat maps, doctor review and share links. User accounts, mail and other settings are kept.</p>
        <label className="mt-4 block"><span className="label">Type DELETE PATIENT RECORDS to confirm</span><input className="input" value={recText} onChange={(e) => setRecText(e.target.value)} autoFocus /></label>
      </Modal>
      <Card className="mt-6 ring-red-200 dark:ring-red-900/50">
        <CardHeader icon={AlertTriangle} title="Start fresh (factory reset)" subtitle="Deletes every account, analysis, setting and picture. The app then starts like on a new computer." />
        <div className="flex flex-wrap items-center justify-between gap-3 p-5">
          <p className="max-w-xl text-sm text-ink2">A safety backup is made first and kept in the list above, so a mistake can be undone with Restore. Everyone is signed out; you then create the first account again.</p>
          <Button variant="danger" onClick={() => { setWipe(true); setWipeText('') }}><Trash2 className="h-4 w-4" /> Delete everything…</Button>
        </div>
      </Card>
      <Modal open={wipe} onClose={() => busy !== 'wipe' && setWipe(false)} title="Delete everything?"
        footer={<><Button variant="ghost" onClick={() => setWipe(false)} disabled={busy === 'wipe'}>Cancel</Button>
          <Button variant="danger" disabled={wipeText !== 'DELETE EVERYTHING' || busy === 'wipe'} onClick={doWipe}>{busy === 'wipe' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />} Delete everything</Button></>}>
        <p className="text-sm text-ink2">All accounts (including yours), analyses, patients, reviews, share links, settings and pictures are deleted.</p>
        <label className="mt-4 block"><span className="label">Type DELETE EVERYTHING to confirm</span><input className="input" value={wipeText} onChange={(e) => setWipeText(e.target.value)} autoFocus /></label>
      </Modal>
      <Modal open={!!restore} onClose={() => busy !== 'restore' && setRestore(null)} title="Restore the database"
        footer={<><Button variant="ghost" onClick={() => setRestore(null)} disabled={busy === 'restore'}>Cancel</Button>
          <Button variant="danger" disabled={typed !== 'RESTORE' || busy === 'restore'} onClick={doRestore}>{busy === 'restore' ? <Loader2 className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4" />} Restore</Button></>}>
        <p className="text-sm text-ink2">Everything is replaced by <b className="font-mono">{restore?.name || restore?.file?.name}</b>: users, analyses and settings. Changes made since then are lost. A safety backup of the current database is made first, so you can undo this.</p>
        <label className="mt-4 block"><span className="label">Type RESTORE to confirm</span><input className="input" value={typed} onChange={(e) => setTyped(e.target.value)} autoFocus /></label>
      </Modal>
    </>
  )
}


/** Copies of every automatic backup in a folder of your choice (Google Drive sync folder, USB stick, NAS). */
function CopyFolder({ onRestored }) {
  const toast = useToast()
  const { data, reload } = useAsync(() => adminApi.backupCopy(), [])
  const [dir, setDir] = useState(null)
  const [keep, setKeep] = useState(14)
  const [busy, setBusy] = useState('')
  const [restore, setRestore] = useState(null)
  const [typed, setTyped] = useState('')
  useEffect(() => { if (data) { setDir(data.settings.dir || ''); setKeep(data.settings.keep || 14) } }, [data])
  const save = async (value) => {
    setBusy('save')
    try {
      const r = await adminApi.setBackupCopy({ dir: value, keep })
      toast.success(value ? 'Backups will be copied to this folder' : 'Copying switched off', r.copied_now?.copied ? 'The newest backup was copied now.' : undefined)
      reload()
    } catch (e) { toast.error('Not saved', errorMessage(e)) } finally { setBusy('') }
  }
  const doRestore = async () => {
    setBusy('restore')
    try { await adminApi.restoreBackupCopy(restore); toast.success('Database restored from the copy'); onRestored() } catch (e) { toast.error('Restore failed', errorMessage(e)); setBusy('') }
  }
  if (!data || dir === null) return <Skeleton className="mt-6 h-40" />
  return (
    <Card className="mt-6">
      <CardHeader icon={FolderSync} title="Copy backups to a folder" subtitle="Every automatic daily backup is also copied here, encrypted. Pick your Google Drive / Dropbox / OneDrive sync folder to keep a copy in the cloud, or a USB stick or network drive." />
      <div className="space-y-4 p-5">
        <div className="flex flex-wrap items-end gap-3">
          <label className="min-w-[16rem] flex-1"><span className="label">Folder (full path)</span>
            <input className="input font-mono" placeholder="/home/you/Google Drive/SkinFair backups" value={dir} onChange={(e) => setDir(e.target.value)} /></label>
          <label className="w-36"><span className="label">Keep newest</span>
            <select className="input" value={keep} onChange={(e) => setKeep(Number(e.target.value))}>{[7, 14, 30, 60, 90].map((n) => <option key={n} value={n}>{n} copies</option>)}</select></label>
          <Button onClick={() => save(dir)} disabled={busy === 'save' || !dir.trim()}>{busy === 'save' ? <Loader2 className="h-4 w-4 animate-spin" /> : <FolderSync className="h-4 w-4" />} Save</Button>
          {data.settings.dir && <Button variant="ghost" onClick={() => { setDir(''); save('') }}>Stop copying</Button>}
        </div>
        <p className="text-xs text-muted">Google Drive: install Google Drive for desktop (or <code className="font-mono">rclone</code> / <code className="font-mono">insync</code> on Linux) and choose a folder inside it. The copies are encrypted with this installation's secret key: keep a note of where the app is installed, a copy alone cannot be opened elsewhere.</p>
        {data.copies.length > 0 && (
          <ul className="divide-y divide-line rounded-2xl ring-1 ring-line">
            {data.copies.slice(0, 10).map((b) => (
              <li key={b.name} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-sm">
                <span className="font-mono text-xs text-ink">{b.name}</span>
                <span className="text-xs text-muted">{fmtDate(b.created_at)} · {bytes(b.bytes)}</span>
                <Button size="sm" variant="ghost" onClick={() => { setRestore(b.name); setTyped('') }}><RotateCcw className="h-3.5 w-3.5" /> Restore</Button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <Modal open={!!restore} onClose={() => busy !== 'restore' && setRestore(null)} title="Restore from the copy folder"
        footer={<><Button variant="ghost" onClick={() => setRestore(null)} disabled={busy === 'restore'}>Cancel</Button>
          <Button variant="danger" disabled={typed !== 'RESTORE' || busy === 'restore'} onClick={doRestore}>{busy === 'restore' ? <Loader2 className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4" />} Restore</Button></>}>
        <p className="text-sm text-ink2">Everything is replaced by <b className="font-mono">{restore}</b>. A safety backup of the current database is made first.</p>
        <label className="mt-4 block"><span className="label">Type RESTORE to confirm</span><input className="input" value={typed} onChange={(e) => setTyped(e.target.value)} autoFocus /></label>
      </Modal>
    </Card>
  )
}
