import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import BodyMap, { RISK_FILL } from './BodyMap'
import { mountAnatomy, webglOK } from '../three/anatomy'
import { HAIR_COLORS, HAIR_STYLES, PANTS_COLORS, SKIN_TONES, TOP_COLORS, loadAvatar, saveAvatar } from '../three/avatar'
import { STAGE_BG } from '../three/stage'
import MedicalBackdrop from './MedicalBackdrop'
import { useAuth } from '../context/AuthContext'

/** Anatomical 3D body (see-through skin over muscles, ribs and nerves) with a glowing marker at every body site
 *  where lesions were analysed, coloured by the highest risk found there. Drag to turn it; Front / Back turn it
 *  for you. Falls back to the flat body map when the device has no WebGL. */

const TOUCH = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches
const RANK = { low: 0, medium: 1, high: 2 }
// marker positions on the skin (metres, feet at y = 0, facing +z)
const SPOTS = {
  scalp: [[0, 1.79, 0.0]],
  face: [[0, 1.64, 0.112]],
  ear: [[0.104, 1.658, 0], [-0.104, 1.658, 0]],
  neck: [[0, 1.52, 0.062]],
  chest: [[0, 1.27, 0.118]],
  abdomen: [[0, 1.06, 0.098]],
  back: [[0, 1.22, -0.11]],
  genital: [[0, 0.875, 0.1]],
  'upper extremity': [[0.275, 1.24, 0.062], [-0.275, 1.24, 0.062]],
  hand: [[0.457, 0.812, 0.068], [-0.457, 0.812, 0.068]],
  'lower extremity': [[0.1, 0.6, 0.095], [-0.1, 0.6, 0.095]],
  foot: [[0.1, 0.04, 0.15], [-0.1, 0.04, 0.15]],
}
// the same sites on the 3D figure avatar (shorter, chubbier proportions with a big head)
const FIGURE_SPOTS = {
  scalp: [[0, 1.8, 0.02]],
  face: [[0, 1.44, 0.2]],
  ear: [[0.205, 1.47, 0.0], [-0.205, 1.47, 0.0]],
  neck: [[0, 1.3, 0.12]],
  chest: [[0, 1.13, 0.19]],
  abdomen: [[0, 0.96, 0.2]],
  back: [[0, 1.08, -0.19]],
  genital: [[0, 0.72, 0.16]],
  'upper extremity': [[0.27, 1.06, 0.08], [-0.27, 1.06, 0.08]],
  hand: [[0.26, 0.68, 0.08], [-0.26, 0.68, 0.08]],
  'lower extremity': [[0.12, 0.42, 0.15], [-0.12, 0.42, 0.15]],
  foot: [[0.12, 0.05, 0.2], [-0.12, 0.05, 0.2]],
}
const ALIASES = { trunk: ['chest', 'abdomen', 'back'], acral: ['hand', 'foot'] }

export default function Body3D({ sites = [], selected, onSelect, latestSite, focusSite, height = 'h-[460px] sm:h-[520px]', startLayer = 'avatar', fill = false }) {
  const host = useRef(null)
  const api = useRef(null)
  const [view, setView] = useState('front')
  const [ready, setReady] = useState(0)
  const [layer, setLayer] = useState(startLayer)
  const [focused, setFocused] = useState(null) // { site, info }
  const [look, setLook] = useState(loadAvatar)
  const [editing, setEditing] = useState(false)
  const spots = layer === 'avatar' && look.kind !== 'cartoon' ? FIGURE_SPOTS : SPOTS
  const spotsRef = useRef(spots)
  spotsRef.current = spots
  const changeLook = (patch) => setLook((l) => { const n = { ...l, ...patch }; saveAvatar(n); api.current?.setAvatar?.(n); return n })
  const selectSite = useCallback((info, pos, site) => {
    onSelect?.(info)
    setFocused({ site, info })
    api.current?.focus(pos || spotsRef.current[site]?.[0])
  }, [onSelect])
  const showAll = () => { setFocused(null); api.current?.focus(null) }
  useEffect(() => { api.current?.setMode?.(layer) }, [layer, ready])
  // phones with little memory start with the light flat body map (one tap shows the 3D body; the choice is kept)
  const lowPower = typeof navigator !== 'undefined' && navigator.deviceMemory && navigator.deviceMemory <= 3
  const [prefer3d, setPrefer3d] = useState(() => { try { return localStorage.getItem('skinfair_3d') === '1' } catch { return false } })
  const [fallback, setFallback] = useState(() => !webglOK() || (lowPower && !prefer3d))
  const { user } = useAuth() || {}
  const faceUrl = user?.avatar_url || null
  useEffect(() => { api.current?.setFace?.(faceUrl) }, [faceUrl, ready])

  // site → {count, max_risk, sources}
  const bySite = useMemo(() => {
    const out = {}
    for (const s of sites) {
      for (const t of ALIASES[s.site] || [s.site]) {
        if (!SPOTS[t]) continue
        const cur = out[t]
        out[t] = cur ? { ...cur, count: cur.count + s.count, max_risk: RANK[s.max_risk] > RANK[cur.max_risk] ? s.max_risk : cur.max_risk, sources: [...cur.sources, s.site] }
          : { ...s, sources: [s.site] }
      }
    }
    return out
  }, [sites])

  useEffect(() => {
    if (fallback || !host.current) return undefined
    let st
    const onFrame = (t) => {
      for (const m of st?.markers.children || []) {
        if (!m.userData.halo) continue
        const k = 1 + 0.35 * (0.5 + 0.5 * Math.sin(t * 3 + m.userData.phase))
        m.scale.setScalar(m.userData.base * k * (m.userData.hot ? 1.35 : 1))
        m.material.opacity = 0.6 - 0.4 * (k - 1) / 0.35
      }
    }
    try { st = mountAnatomy(host.current, { onFrame, mode: layer }) } catch { setFallback(true); return undefined }
    const { renderer, camera, markers } = st
    const ray = new THREE.Raycaster()
    const ptr = new THREE.Vector2()
    const pick = (ev) => {
      const r = renderer.domElement.getBoundingClientRect()
      ptr.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1)
      ray.setFromCamera(ptr, camera)
      const o = ray.intersectObjects(markers.children.filter((m) => m.userData.info), false)[0]?.object
      return o && { ...o.userData, pos: o.position.toArray() }
    }
    let down = null
    const onDown = (e) => { down = [e.clientX, e.clientY] }
    const onUp = (e) => {
      if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 6) return
      const d = pick(e)
      if (d?.info) api.current?.select?.(d.info, d.pos, d.site)
    }
    const onMove = (e) => { renderer.domElement.style.cursor = pick(e)?.info ? 'pointer' : 'grab' }
    renderer.domElement.addEventListener('pointerdown', onDown)
    renderer.domElement.addEventListener('pointerup', onUp)
    renderer.domElement.addEventListener('pointermove', onMove)
    api.current = { markers, turn: st.turn, focus: st.focus, setMode: st.setMode, setFace: st.setFace, setAvatar: st.setAvatar }
    setReady((n) => n + 1)
    return () => {
      renderer.domElement.removeEventListener('pointerdown', onDown)
      renderer.domElement.removeEventListener('pointerup', onUp)
      renderer.domElement.removeEventListener('pointermove', onMove)
      st.dispose()
      api.current = null
    }
  }, [fallback])

  // markers follow the data
  useEffect(() => {
    const a = api.current
    if (!a) return
    a.select = selectSite
    const g = a.markers
    while (g.children.length) { const c = g.children.pop(); c.geometry.dispose(); c.material.dispose() }
    for (const [site, pts] of Object.entries(spots)) {
      const info = bySite[site]
      pts.forEach(([x, y, z], i) => {
        const col = new THREE.Color(info ? RISK_FILL[info.max_risk] : '#ffffff')
        const hot = info && (latestSite && info.sources.includes(latestSite) || selected && info.sources.includes(selected))
        const dot = new THREE.Mesh(new THREE.SphereGeometry(info ? 0.022 + Math.min(info.count, 8) * 0.002 : 0.011, 24, 12),
          new THREE.MeshStandardMaterial({ color: col, emissive: col, emissiveIntensity: info ? 1.2 : 0.4, roughness: 0.3, transparent: !info, opacity: info ? 1 : 0.6 }))
        dot.position.set(x, y, z)
        dot.renderOrder = 3
        dot.userData = { info, site }
        g.add(dot)
        if (info) {
          const halo = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 12), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.4, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending }))
          halo.position.set(x, y, z)
          halo.renderOrder = 4
          halo.userData = { halo: true, base: 0.045 + Math.min(info.count, 8) * 0.003, phase: i + site.length, hot, info, site }
          g.add(halo)
        }
      })
    }
  }, [bySite, selected, latestSite, selectSite, ready, spots])

  useEffect(() => { api.current?.turn(view) }, [view])
  // show one spot (e.g. the lesion just analysed): turn to its side and fly the camera to it
  useEffect(() => {
    if (!ready || !focusSite) return undefined
    const t = setTimeout(() => {
      const site = SPOTS[focusSite] ? focusSite : (ALIASES[focusSite] || [])[0]
      if (!site) return
      setView(site === 'back' ? 'back' : 'front')
      setTimeout(() => selectSite(bySite[site] || { count: 1, max_risk: 'low', sources: [focusSite] }, spotsRef.current[site][0], site), 700)
    }, 400)
    return () => clearTimeout(t)
  }, [ready, focusSite]) // eslint-disable-line react-hooks/exhaustive-deps

  if (fallback) {
    return (
      <div className="relative w-full">
        <BodyMap sites={sites} selected={selected} onSelect={onSelect} />
        {webglOK() && lowPower && !prefer3d && (
          <button type="button" onClick={() => { try { localStorage.setItem('skinfair_3d', '1') } catch { /* private mode */ } setPrefer3d(true); setFallback(false) }}
            className="absolute right-2 top-2 rounded-full bg-brand-600 px-3 py-1.5 text-xs font-bold text-white shadow">Show in 3D</button>
        )}
      </div>
    )
  }
  const analysed = Object.entries(bySite)
  return (
    <div className={`relative flex w-full flex-col items-center ${fill ? 'h-full min-h-0' : ''}`}>
      <div className={`body3d-stage relative w-full overflow-hidden rounded-[28px] shadow-pop ring-1 ring-white/10 ${fill ? 'min-h-0 flex-1' : 'max-w-[420px]'}`} style={{ background: STAGE_BG }}>
        <div className="absolute left-1/2 top-3 z-10 inline-flex -translate-x-1/2 rounded-full bg-white/10 p-1 ring-1 ring-white/15 backdrop-blur" role="group" aria-label="Body view">
          {['front', 'back'].map((v) => (
            <button key={v} onClick={() => setView(v)} aria-pressed={view === v}
              className={`rounded-full px-4 py-1.5 text-sm font-semibold capitalize transition ${view === v ? 'bg-white text-slate-900' : 'text-white/75 hover:text-white'}`}>{v}</button>
          ))}
        </div>
        <MedicalBackdrop />
        <div ref={host} className={`relative z-[1] ${fill ? 'h-full' : height} w-full cursor-grab`} role="img"
          aria-label={`3D body: ${analysed.map(([s, i]) => `${s} ${i.count} analyses, highest risk ${i.max_risk}`).join('; ') || 'no analyses with a body site yet'}. Drag to turn.`} />
        <div className="absolute right-3 top-14 z-10 flex flex-col gap-1 rounded-2xl bg-white/10 p-1 ring-1 ring-white/15 backdrop-blur" role="group" aria-label="Body layers">
          {[['avatar', 'Avatar'], ['anatomy', 'Anatomy'], ['skin', 'Skin'], ['muscle', 'Muscles'], ['xray', 'X-ray']].map(([k, l]) => (
            <button key={k} onClick={() => setLayer(k)} aria-pressed={layer === k}
              className={`rounded-xl px-2.5 py-1 text-[11px] font-bold transition ${layer === k ? 'bg-white text-slate-900' : 'text-white/75 hover:text-white'}`}>{l}</button>
          ))}
        </div>
        {layer === 'avatar' && !focused && (
          <button onClick={() => setEditing((v) => !v)} aria-expanded={editing}
            className="absolute left-3 top-14 z-10 rounded-xl bg-white/90 px-2.5 py-1 text-[11px] font-bold text-slate-900 shadow hover:bg-white">{editing ? 'Done' : 'Customise'}</button>
        )}
        {layer === 'avatar' && editing && (
          <div className="absolute inset-x-3 bottom-3 z-20 space-y-2.5 rounded-2xl bg-slate-950/85 p-3 text-white shadow-pop ring-1 ring-white/10" role="group" aria-label="Customise avatar">
            <div className="flex gap-1" role="radiogroup" aria-label="Avatar">
              {[['figure', '3D figure'], ['cartoon', 'Cartoon']].map(([k, l]) => (
                <button key={k} role="radio" aria-checked={look.kind === k} onClick={() => changeLook({ kind: k })}
                  className={`flex-1 rounded-lg px-2 py-1 text-[11px] font-bold ${look.kind === k ? 'bg-white text-slate-900' : 'bg-white/10 hover:bg-white/20'}`}>{l}</button>
              ))}
            </div>
            {look.kind === 'cartoon' ? <>
            <Swatches label="Skin tone" items={SKIN_TONES.map(([k, c]) => [k, c, `Type ${k}`])} value={look.skin} onPick={(v) => changeLook({ skin: v })} />
            <div>
              <p className="mb-1 text-[10px] font-bold uppercase tracking-wider text-white/60">Hair</p>
              <div className="flex flex-wrap gap-1">{HAIR_STYLES.map(([k, l]) => (
                <button key={k} onClick={() => changeLook({ hair: k })} aria-pressed={look.hair === k}
                  className={`rounded-lg px-2 py-0.5 text-[11px] font-semibold ${look.hair === k ? 'bg-white text-slate-900' : 'bg-white/10 hover:bg-white/20'}`}>{l}</button>))}</div>
            </div>
            <Swatches label="Hair colour" items={HAIR_COLORS.map((c) => [c, c, c])} value={look.hairColor} onPick={(v) => changeLook({ hairColor: v })} />
            <Swatches label="Jacket" items={TOP_COLORS.map((c) => [c, c, c])} value={look.top} onPick={(v) => changeLook({ top: v })} />
            <Swatches label="Trousers" items={PANTS_COLORS.map((c) => [c, c, c])} value={look.pants} onPick={(v) => changeLook({ pants: v })} />
            </> : <p className="text-[11px] text-white/70">Switch to Cartoon to choose skin tone, hair and clothes.</p>}
          </div>
        )}
        {focused ? (
          <button onClick={showAll} className="absolute bottom-3 left-1/2 z-10 -translate-x-1/2 rounded-full bg-white px-4 py-2 text-xs font-bold text-slate-900 shadow-pop hover:bg-white/90">Show whole body</button>
        ) : <p className="pointer-events-none absolute bottom-3 left-0 right-0 text-center text-[11px] font-medium text-white/55">{TOUCH ? 'Drag to turn · pinch to zoom · tap a marker' : 'Drag to turn · scroll to zoom · tap a marker to zoom in'}</p>}
      </div>
      <div className={`flex flex-none flex-wrap justify-center text-muted ${fill ? 'mt-2 gap-x-3 gap-y-1 text-[11px] font-semibold' : 'mt-3 gap-4 text-xs'}`}>
        {Object.entries(RISK_FILL).map(([k, c]) => <span key={k} className="flex items-center gap-1.5 capitalize"><span className="h-2.5 w-2.5 rounded-full" style={{ background: c }} />{k} risk</span>)}
        <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full bg-white ring-1 ring-line" />no analyses</span>
      </div>
      {/* keyboard / screen-reader access to the analysed sites */}
      {analysed.length > 0 && (
        <div className={`flex flex-none flex-wrap justify-center gap-1.5 ${fill ? 'mt-1.5' : 'mt-2'}`}>
          {analysed.map(([s, i]) => (
            <button key={s} onClick={() => selectSite(i, null, s)} className="rounded-full px-2.5 py-1 text-[11px] font-semibold capitalize ring-1 ring-inset"
              style={{ color: i.max_risk === 'medium' ? '#9A9314' : RISK_FILL[i.max_risk], boxShadow: `inset 0 0 0 1px ${RISK_FILL[i.max_risk]}55` }}>{s} · {i.count}</button>
          ))}
        </div>
      )}
    </div>
  )
}

function Swatches({ label, items, value, onPick }) {
  return (
    <div>
      <p className="mb-1 text-[10px] font-bold uppercase tracking-wider text-white/60">{label}</p>
      <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={label}>
        {items.map(([k, c, name]) => (
          <button key={k} role="radio" aria-checked={value === k} aria-label={name} title={name} onClick={() => onPick(k)}
            className={`h-6 w-6 rounded-full ring-2 transition ${value === k ? 'ring-white scale-110' : 'ring-white/20 hover:ring-white/60'}`} style={{ background: c }} />
        ))}
      </div>
    </div>
  )
}
