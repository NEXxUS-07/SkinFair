import { useEffect, useMemo, useRef, useState } from 'react'
import { Box, Camera, ImagePlus, Loader2, RotateCcw, Ruler, Trash2, X } from 'lucide-react'
import * as THREE from 'three'
import { Button, Card, EmptyState, ErrorAlert, PageHeader } from '../components/ui'
import Scan3DDemo from '../components/Scan3DDemo'
import { useToast } from '../context/ToastContext'
import useAsync from '../hooks/useAsync'
import { errorMessage, mediaUrl, scan3dApi } from '../utils/api'
import { fmtDate } from '../utils/classes'
import { feel } from '../utils/feel'

/** 10.0 3D skin scan: 3-8 photos of a spot from slightly different angles -> height map, height, size, volume. */
export default function Scan3D() {
  const toast = useToast()
  const cam = useRef(null)
  const gal = useRef(null)
  const [files, setFiles] = useState([])
  const [label, setLabel] = useState('')
  const [coin, setCoin] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [res, setRes] = useState(null)
  const hist = useAsync(() => scan3dApi.list(), [])
  const add = (list) => setFiles((f) => [...f, ...Array.from(list || [])].slice(0, 8))
  const urls = useMemo(() => files.map((f) => URL.createObjectURL(f)), [files])
  useEffect(() => () => urls.forEach((u) => URL.revokeObjectURL(u)), [urls])

  const run = async () => {
    setBusy(true); setError('')
    try {
      const r = await scan3dApi.scan(files, { label, coinMm: coin ? Number(coin) : undefined })
      setRes(r); feel.done(); hist.reload(); setFiles([])
    } catch (e) { setError(errorMessage(e)); feel.error() } finally { setBusy(false) }
  }
  const remove = async (id) => {
    if (!window.confirm('Delete this 3D scan?')) return
    try { await scan3dApi.remove(id); hist.reload(); if (res?.id === id) setRes(null) } catch (e) { toast.error('Not deleted', errorMessage(e)) }
  }
  const scans = Array.isArray(hist.data) ? hist.data : []
  const field = 'w-full rounded-2xl border border-line bg-surface px-3.5 py-2.5 text-[14px] text-ink outline-none focus:border-accent'

  return (
    <div className="animate-fadein space-y-5" data-testid="scan3d-page">
      <PageHeader title="3D skin scan" subtitle="Move the phone around a spot: see it in 3D and measure how raised it is" />
      <input ref={cam} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => { add(e.target.files); e.target.value = '' }} />
      <input ref={gal} type="file" accept="image/*" multiple className="hidden" onChange={(e) => { add(e.target.files); e.target.value = '' }} />

      {!res && (
        <Card className="grid gap-4 p-3 sm:p-4 md:grid-cols-2 md:gap-5">
          <Scan3DDemo done={files.length} className="md:min-h-full" />
          <div className="space-y-4 p-1 md:py-2 md:pr-2">
          <div>
            <p className="text-[17px] font-extrabold tracking-tight text-ink" data-testid="scan-next">{files.length === 0 ? 'Take the first photo straight above the spot' : files.length < 3 ? `Photo ${files.length + 1}: move 1-3 cm to the side` : files.length < 8 ? 'Good. Add more or build the 3D view' : 'All 8 photos taken'}</p>
            <div className="mt-2 flex gap-1.5" aria-label={`${files.length} of 8 photos`}>{Array.from({ length: 8 }, (_, k) => <i key={k} className={`h-1.5 flex-1 rounded-full transition-colors ${k < files.length ? 'bg-emerald-500' : k < 3 ? 'bg-brand-600/35' : 'bg-line'}`} />)}</div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => cam.current?.click()} disabled={files.length >= 8} data-testid="scan-cam"><Camera className="h-4 w-4" /> Take photo {files.length ? `${files.length + 1}` : '1'}</Button>
            <Button variant="secondary" onClick={() => gal.current?.click()} disabled={files.length >= 8}><ImagePlus className="h-4 w-4" /> From gallery</Button>
          </div>
          {files.length > 0 && (
            <ul className="flex gap-2 overflow-x-auto pb-1">
              {urls.map((u, i) => (
                <li key={u} className="relative flex-none animate-pop"><img src={u} alt={`Photo ${i + 1}`} className="h-20 w-20 rounded-2xl object-cover" />
                  <button type="button" aria-label={`Remove photo ${i + 1}`} onClick={() => setFiles((f) => f.filter((_, k) => k !== i))} className="absolute -right-1.5 -top-1.5 rounded-full bg-black/70 p-1 text-white"><X className="h-3.5 w-3.5" /></button></li>
              ))}
            </ul>
          )}
          <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-1 xl:grid-cols-2">
            <label className="block"><span className="text-xs font-semibold text-muted">Name of the spot (optional)</span><input className={`${field} mt-1`} value={label} onChange={(e) => setLabel(e.target.value)} maxLength={80} placeholder="e.g. mole on left arm" /></label>
            <label className="block"><span className="text-xs font-semibold text-muted">Coin width in mm (if you used a coin)</span><input className={`${field} mt-1`} inputMode="decimal" value={coin} onChange={(e) => setCoin(e.target.value.replace(/[^0-9.]/g, ''))} placeholder="e.g. 25 for a ₹5 coin" /></label>
          </div>
          {error && <ErrorAlert title="Could not build the 3D view" message={error} onRetry={run} />}
          <Button size="lg" className="w-full" disabled={files.length < 3 || busy} onClick={run} data-testid="scan-run">
            {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <Box className="h-5 w-5" />} {busy ? 'Building the 3D view…' : files.length < 3 ? `Add ${3 - files.length} more photo${3 - files.length === 1 ? '' : 's'}` : `Build 3D from ${files.length} photos`}
          </Button>
          </div>
        </Card>
      )}

      {res && <ScanResult r={res} onAgain={() => setRes(null)} />}

      <Card className="p-5">
        <p className="text-sm font-bold text-ink">Your 3D scans</p>
        {!scans.length ? <div className="mt-3"><EmptyState icon={Box} title="No scans yet" text="Scan the same spot again later to see if it grew." /></div> : (
          <ul className="mt-3 grid gap-2 sm:grid-cols-2">
            {scans.map((s) => (
              <li key={s.id} className="flex items-center gap-3 rounded-2xl bg-subtle p-2.5">
                <img src={mediaUrl(s.image_url)} alt="" className="h-12 w-12 rounded-xl object-cover" />
                <button type="button" className="min-w-0 flex-1 text-left" onClick={() => { setRes(s); setTimeout(() => document.querySelector('[data-testid=scan-result]')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60) }}>
                  <p className="truncate text-sm font-bold text-ink">{s.label || 'Spot'} {s.height_mm != null ? `· ${s.height_mm} mm high` : s.too_flat ? '· flat' : ''}</p>
                  <p className="text-xs text-muted">{fmtDate(s.created_at)}</p>
                </button>
                <button type="button" className="icon-btn h-9 w-9" aria-label="Delete scan" onClick={() => remove(s.id)}><Trash2 className="h-4 w-4" /></button>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  )
}

function Stat({ label, value, range, unit }) {
  return (
    <div className="rounded-2xl bg-subtle p-3.5">
      <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">{label}</p>
      <p className="mt-1 text-[22px] font-extrabold leading-none text-ink">{value ?? '—'}{value != null && <span className="ml-1 text-[13px] font-semibold text-muted">{unit}</span>}</p>
      {range && <p className="mt-1 text-[12px] text-muted">{range[0]}–{range[1]} {unit}</p>}
    </div>
  )
}

export function ScanResult({ r, onAgain }) {
  return (
    <Card className="scroll-mt-24 space-y-4 p-5 sm:p-6" data-testid="scan-result">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div><p className="text-lg font-extrabold text-ink">{r.label || 'Your spot'} in 3D</p><p className="text-xs text-muted">{r.photos_used} of {r.photos_given} photos used · drag to turn it</p></div>
        {onAgain && <Button variant="secondary" onClick={onAgain}><RotateCcw className="h-4 w-4" /> New scan</Button>}
      </div>
      <HeightView map={r.height_map} />
      {r.too_flat ? <p className="rounded-2xl bg-subtle p-3 text-[14px] text-ink2">{r.message}</p> : r.has_scale ? (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Stat label="Height" value={r.height_mm} range={r.height_range_mm} unit="mm" />
          <Stat label="Width" value={r.width_mm} unit="mm" />
          <Stat label="Length" value={r.length_mm} unit="mm" />
          <Stat label="Volume" value={r.volume_mm3} range={r.volume_range_mm3} unit="mm³" />
        </div>
      ) : <p className="flex items-start gap-2 rounded-2xl bg-subtle p-3 text-[14px] text-ink2"><Ruler className="mt-0.5 h-4 w-4 flex-none text-accent" /> {r.message}</p>}
      <p className="text-[12px] text-muted">{r.note}</p>
    </Card>
  )
}

/** The height map as a lit 3D surface (three.js); drag or swipe to turn it, it slowly turns by itself. */
function HeightView({ map }) {
  const box = useRef(null)
  useEffect(() => {
    const el = box.current
    if (!el || !map?.length) return undefined
    let renderer
    try { renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true }) } catch { return undefined }
    const N = map.length
    const w = el.clientWidth, h = el.clientHeight
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1))
    renderer.setSize(w, h)
    el.appendChild(renderer.domElement)
    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera(38, w / h, 0.1, 100)
    camera.position.set(0, -2.3, 1.9); camera.lookAt(0, 0, 0)
    const geo = new THREE.PlaneGeometry(2, 2, N - 1, N - 1)
    const pos = geo.attributes.position
    const col = []
    const c = new THREE.Color()
    for (let i = 0; i < pos.count; i++) {
      const x = i % N, y = Math.floor(i / N)
      // fade the outer edge: the photos' borders never line up perfectly, so the rim of the map is noise
      const e = Math.min(x, y, N - 1 - x, N - 1 - y) / (N * 0.12)
      const v = map[y][x] * (e >= 1 ? 1 : e * e * (3 - 2 * e))
      pos.setZ(i, v * 0.45)
      c.setHSL(0.62 - Math.max(0, v) * 0.62, 0.75, 0.45 + Math.max(0, v) * 0.12)
      col.push(c.r, c.g, c.b)
    }
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3))
    geo.computeVertexNormals()
    const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.05, side: THREE.DoubleSide }))
    scene.add(mesh)
    scene.add(new THREE.AmbientLight(0xffffff, 0.55))
    const sun = new THREE.DirectionalLight(0xffffff, 1.1); sun.position.set(-1, -2, 3); scene.add(sun)
    let rot = 0, drag = null, raf = 0, last = performance.now()
    const down = (e) => { drag = { x: e.clientX, r: rot } }
    const move = (e) => { if (drag) rot = drag.r + (e.clientX - drag.x) * 0.01 }
    const up = () => { drag = null }
    el.addEventListener('pointerdown', down); window.addEventListener('pointermove', move); window.addEventListener('pointerup', up)
    const loop = (t) => {
      const dt = Math.min(0.05, (t - last) / 1000); last = t   // time-based, so 60 and 120 Hz screens turn at the same speed
      if (!drag) rot += dt * 0.35
      mesh.rotation.z = rot
      renderer.render(scene, camera)
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => {
      cancelAnimationFrame(raf)
      el.removeEventListener('pointerdown', down); window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up)
      geo.dispose(); renderer.dispose(); renderer.domElement.remove()
    }
  }, [map])
  return <div ref={box} className="h-[300px] w-full touch-pan-y overflow-hidden rounded-3xl bg-gradient-to-b from-[#0B1122] to-[#1A2541] sm:h-[360px]" role="img" aria-label="3D view of the spot" data-testid="scan-3d-view" />
}
