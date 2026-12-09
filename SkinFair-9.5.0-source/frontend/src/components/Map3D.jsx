import { useEffect, useRef, useState } from 'react'
import * as maplibregl from 'maplibre-gl'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url'
import 'maplibre-gl/dist/maplibre-gl.css'
import { Box, Compass, Map as MapIcon } from 'lucide-react'

maplibregl.setWorkerUrl(workerUrl)   // the map's background worker ships as its own file

// OpenFreeMap: free vector maps from OpenStreetMap data, no key or sign-up; the "liberty" style has 3D buildings
const STYLE = 'https://tiles.openfreemap.org/styles/liberty'

function dot(color, size, ring = '#fff') {
  const el = document.createElement('div')
  el.style.cssText = `width:${size}px;height:${size}px;border-radius:50%;background:${color};border:3px solid ${ring};box-shadow:0 2px 8px rgba(0,0,0,.35);cursor:pointer`
  return el
}

function circle(lat, lon, m) {
  const pts = []
  for (let i = 0; i <= 64; i++) {
    const a = (i / 64) * 2 * Math.PI
    pts.push([lon + (m / (111320 * Math.cos((lat * Math.PI) / 180))) * Math.cos(a), lat + (m / 110540) * Math.sin(a)])
  }
  return { type: 'Feature', geometry: { type: 'Polygon', coordinates: [pts] } }
}

/**
 * Interactive map with real 3D buildings (tilt, rotate, zoom). markers: [{ id, lat, lon, color, size, title, sub,
 * onClick }]; you: [lat, lon]; accuracy: metres; focus: { center: [lat, lon], zoom }; onPick(lat, lon) when set.
 */
export default function Map3D({ you, accuracy, markers = [], focus, onPick, className = 'h-full w-full', interactive = true, start3d = true }) {
  const box = useRef(null)
  const map = useRef(null)
  const objs = useRef([])
  const pickRef = useRef(onPick)
  pickRef.current = onPick
  const [ready, setReady] = useState(false)
  const [three, setThree] = useState(start3d)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    const c = focus?.center || you || [20.59, 78.96]
    let m
    try {
      m = new maplibregl.Map({ container: box.current, style: STYLE, center: [c[1], c[0]], zoom: focus?.zoom ?? 13,
        pitch: start3d ? 55 : 0, bearing: start3d ? -18 : 0, maxPitch: 75, attributionControl: { compact: true },
        cooperativeGestures: false, interactive,
        // smoothness: phones draw at most 2x (3x screens otherwise draw 2.25x more pixels for no visible gain)
        pixelRatio: Math.min(window.devicePixelRatio || 1, 2), fadeDuration: 150, refreshExpiredTiles: false })
    } catch { setFailed(true); return undefined }   // no WebGL on this device
    map.current = m
    if (interactive) m.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'top-right')
    m.on('load', () => {
      m.addSource('acc', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } })
      m.addLayer({ id: 'acc-fill', type: 'fill', source: 'acc', paint: { 'fill-color': '#22c55e', 'fill-opacity': 0.12 } })
      m.addLayer({ id: 'acc-line', type: 'line', source: 'acc', paint: { 'line-color': '#16a34a', 'line-width': 1.5 } })
      setReady(true)
    })
    m.on('error', (e) => { if (e?.error?.status === 0 || /Failed to fetch/i.test(e?.error?.message || '')) setFailed(true) })
    m.on('click', (e) => { if (pickRef.current) pickRef.current(e.lngLat.lat, e.lngLat.lng) })
    return () => { m.remove(); map.current = null }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // markers: you + places
  useEffect(() => {
    const m = map.current
    if (!m) return
    objs.current.forEach((o) => o.remove())
    objs.current = []
    if (you) {
      const mk = new maplibregl.Marker({ element: dot('#2563eb', 18) }).setLngLat([you[1], you[0]])
        .setPopup(new maplibregl.Popup({ offset: 12 }).setText('You are here')).addTo(m)
      objs.current.push(mk)
    }
    for (const p of markers) {
      const el = dot(p.color, p.size || 14)
      el.title = p.title || ''
      const pop = new maplibregl.Popup({ offset: 12, closeButton: false })
      const div = document.createElement('div')
      div.style.cssText = 'font:500 13px/1.4 system-ui,sans-serif;color:#111;max-width:220px'
      const b = document.createElement('b'); b.textContent = p.title || ''; div.appendChild(b)
      if (p.sub) { const s = document.createElement('div'); s.textContent = p.sub; s.style.color = '#555'; div.appendChild(s) }
      pop.setDOMContent(div)
      const mk = new maplibregl.Marker({ element: el }).setLngLat([p.lon, p.lat]).setPopup(pop).addTo(m)
      el.addEventListener('click', () => p.onClick?.())
      objs.current.push(mk)
    }
  }, [you?.[0], you?.[1], markers, ready]) // eslint-disable-line react-hooks/exhaustive-deps

  // accuracy circle
  useEffect(() => {
    const src = ready && map.current?.getSource('acc')
    if (!src) return
    src.setData({ type: 'FeatureCollection', features: you && accuracy && accuracy < 3000 ? [circle(you[0], you[1], accuracy)] : [] })
  }, [ready, you?.[0], you?.[1], accuracy]) // eslint-disable-line react-hooks/exhaustive-deps

  // fly to a new focus
  useEffect(() => {
    if (!map.current || !focus?.center) return
    map.current.flyTo({ center: [focus.center[1], focus.center[0]], zoom: focus.zoom ?? map.current.getZoom(), speed: 1.4, essential: true })
  }, [focus?.center?.[0], focus?.center?.[1], focus?.zoom]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { if (map.current) map.current.getCanvas().style.cursor = onPick ? 'crosshair' : '' }, [onPick])

  const toggle3d = () => {
    const m = map.current
    if (!m) return
    const on = !three
    setThree(on)
    m.easeTo({ pitch: on ? 55 : 0, bearing: on ? -18 : 0, duration: 800 })
  }

  if (failed) {
    return (
      <div className={`${className} flex flex-col items-center justify-center gap-2 bg-subtle p-6 text-center text-sm text-muted`}>
        <MapIcon className="h-8 w-8" />
        <p>The map could not load. Check the internet connection; the list of places still works.</p>
      </div>
    )
  }
  return (
    <div className={`relative ${className}`}>
      <div ref={box} className="h-full w-full" />
      {interactive && (
        <div className="absolute bottom-8 left-3 z-10 flex gap-2">
          <button type="button" onClick={toggle3d} className="inline-flex items-center gap-1.5 rounded-full bg-white/95 px-3 py-1.5 text-xs font-bold text-slate-800 shadow-md ring-1 ring-black/10" aria-pressed={three}>
            {three ? <MapIcon className="h-3.5 w-3.5" /> : <Box className="h-3.5 w-3.5" />} {three ? '2D' : '3D'}
          </button>
          <button type="button" onClick={() => map.current?.easeTo({ bearing: 0, duration: 500 })} className="inline-flex items-center gap-1.5 rounded-full bg-white/95 px-3 py-1.5 text-xs font-bold text-slate-800 shadow-md ring-1 ring-black/10" aria-label="Face north"><Compass className="h-3.5 w-3.5" /> North</button>
        </div>
      )}
    </div>
  )
}
