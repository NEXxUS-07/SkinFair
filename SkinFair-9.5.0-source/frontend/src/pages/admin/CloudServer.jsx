import { useEffect, useState } from 'react'
import { CheckCircle2, Cloud, Download, Loader2, PackageOpen, Save, Server, Upload, XCircle } from 'lucide-react'
import { Button, Card, CardHeader, ErrorAlert, Skeleton, Switch } from '../../components/ui'
import { useToast } from '../../context/ToastContext'
import api, { download, errorMessage } from '../../utils/api'

const OPTIONS = [
  ['Your own server (recommended)', 'Any Linux server with 2–4 GB of RAM (Oracle Cloud free tier, Hetzner, DigitalOcean…) and a domain name. One command installs everything with HTTPS:',
    'sudo bash deploy/install-server.sh skin.your-clinic.org you@your-clinic.org'],
  ['Docker', 'On any computer or server with Docker (put it behind HTTPS):', 'docker build -t skinfair . && docker run -d -p 8000:8000 -v skinfair-data:/data --restart always skinfair'],
  ['Hugging Face Spaces (free)', 'A free always-on demo server, from this project folder:', 'bash deploy/push_to_hf_space.sh <your-hf-user>/skinfair-ai'],
]

/** Super admin: run SkinFair on a cloud server so phones work anywhere without this computer. */
export default function CloudServer() {
  const toast = useToast()
  const [c, setC] = useState(null)
  const [err, setErr] = useState('')
  const [url, setUrl] = useState('')
  const [moved, setMoved] = useState(false)
  const [check, setCheck] = useState(null)
  const [busy, setBusy] = useState('')
  const [pw, setPw] = useState('')
  const [imp, setImp] = useState({ file: null, password: '', confirm: '' })
  const load = () => api.get('/admin/cloud').then((r) => { setC(r.data); setUrl(r.data.url || ''); setMoved(!!r.data.moved); setErr('') }).catch((e) => setErr(errorMessage(e)))
  useEffect(() => { load() }, [])
  if (err) return <ErrorAlert message={err} onRetry={load} />
  if (!c) return <Skeleton className="h-96" />
  const run = async (key, fn) => { setBusy(key); try { await fn() } catch (e) { toast.error('Did not work', errorMessage(e)) } finally { setBusy('') } }
  const doCheck = () => run('check', async () => setCheck((await api.post('/admin/cloud/check', { url })).data))
  const save = () => run('save', async () => { setC((await api.put('/admin/cloud', { url: url || null, moved })).data); toast.success('Saved', moved ? 'Phones are offered to switch to the cloud server.' : '') })
  const doExport = () => run('export', async () => {
    const r = await api.post('/admin/cloud/export', { password: pw }, { responseType: 'blob', timeout: 0 })
    download(r.data, `skinfair-move-${new Date().toISOString().slice(0, 10)}.sfmove`); setPw('')
    toast.success('Move package downloaded', 'Keep the password: the package cannot be opened without it.')
  })
  const doImport = () => run('import', async () => {
    const fd = new FormData(); fd.append('file', imp.file)
    const r = (await api.post('/admin/cloud/import', fd, { params: { password: imp.password, confirm: imp.confirm }, timeout: 0 })).data
    toast.success('Clinic data imported', `${r.files} photos. Everyone signs in again.`)
    setTimeout(() => window.location.assign('/login'), 1500)
  })
  return (
    <div className="space-y-6">
      <Card>
        <CardHeader icon={Cloud} title="Cloud server" subtitle="Run SkinFair on a server that is always on: phones work from anywhere, even when this computer is off." />
        <ol className="space-y-3 p-5">
          {OPTIONS.map(([t, d, cmd], i) => (
            <li key={t} className="rounded-2xl bg-subtle p-4">
              <p className="flex items-center gap-2 text-sm font-bold text-ink"><Server className="h-4 w-4 text-accent" />{i + 1}. {t}</p>
              <p className="mt-1 text-xs text-muted">{d}</p>
              <code className="mt-2 block overflow-x-auto whitespace-nowrap rounded-xl bg-surface px-3 py-2 text-xs text-ink ring-1 ring-line">{cmd}</code>
            </li>
          ))}
        </ol>
        <p className="px-5 pb-5 text-xs text-muted">The full guide is in the README (Deployment). The AI models come with the server; it needs about 2 GB of memory.</p>
      </Card>
      <Card>
        <CardHeader icon={Server} title="Cloud server address" subtitle="Check it, save it, and when the clinic has moved, offer every phone to switch." />
        <div className="space-y-4 p-5">
          <div className="flex flex-wrap gap-2">
            <input className="input min-w-0 flex-1" placeholder="https://skin.your-clinic.org" value={url} onChange={(e) => setUrl(e.target.value)} />
            <Button variant="secondary" onClick={doCheck} disabled={!url || !!busy}>{busy === 'check' ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />} Check</Button>
          </div>
          {check && <p className={`flex items-center gap-2 text-sm font-semibold ${check.ok ? 'text-emerald-700 dark:text-emerald-300' : 'text-red-600'}`}>{check.ok ? <CheckCircle2 className="h-4 w-4" /> : <XCircle className="h-4 w-4" />}{check.detail}</p>}
          <div className="flex items-center justify-between gap-3 rounded-2xl bg-subtle p-3">
            <span className="text-sm"><b className="text-ink">The clinic has moved to the cloud server</b><span className="block text-xs text-muted">Phones connected to this computer show "Your clinic moved" with a button to switch.</span></span>
            <Switch checked={moved} onChange={setMoved} label="The clinic has moved" disabled={!url} />
          </div>
          <div className="flex justify-end"><Button onClick={save} disabled={!!busy}>{busy === 'save' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save</Button></div>
        </div>
      </Card>
      <Card>
        <CardHeader icon={PackageOpen} title="Move the clinic's data" subtitle="Accounts, patients, analyses, messages and photos, in one password-protected file." />
        {!c.built_in_database ? <p className="p-5 text-sm text-muted">This server uses an external database: moving data needs the built-in database.</p> : (
          <div className="grid gap-6 p-5 lg:grid-cols-2">
            <div className="space-y-3">
              <p className="text-sm font-bold text-ink">1. On this computer: download the package</p>
              <input className="input" type="password" autoComplete="new-password" placeholder="Choose a password (at least 10 characters)" value={pw} onChange={(e) => setPw(e.target.value)} />
              <Button onClick={doExport} disabled={pw.length < 10 || !!busy}>{busy === 'export' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />} Download move package</Button>
            </div>
            <div className="space-y-3">
              <p className="text-sm font-bold text-ink">2. On the cloud server: import it</p>
              <input className="input" type="file" accept=".sfmove" onChange={(e) => setImp({ ...imp, file: e.target.files?.[0] || null })} />
              <input className="input" type="password" autoComplete="off" placeholder="The package's password" value={imp.password} onChange={(e) => setImp({ ...imp, password: e.target.value })} />
              <input className="input" placeholder="Type MOVE to replace this server's data" value={imp.confirm} onChange={(e) => setImp({ ...imp, confirm: e.target.value })} />
              <Button variant="danger" onClick={doImport} disabled={!imp.file || imp.password.length < 10 || imp.confirm !== 'MOVE' || !!busy}>{busy === 'import' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />} Import and replace data</Button>
            </div>
            <p className="text-xs text-muted lg:col-span-2">Importing replaces the data on that server (a safety backup is made first). Then sign in there with your usual account. The mail password and other saved keys are encrypted for this computer only: enter them again on the cloud server.</p>
          </div>
        )}
      </Card>
    </div>
  )
}
