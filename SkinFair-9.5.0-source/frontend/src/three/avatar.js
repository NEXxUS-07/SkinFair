import * as THREE from 'three'

/**
 * Friendly cartoon avatar (SkinFair's own design): cel-shaded with a dark outline, a big head with a smile, hair,
 * an open jacket over a T-shirt, trousers and trainers. Built from simple shapes (light enough for phones), same size
 * and pose as the anatomy figure so the lesion markers sit on the right body areas. Customisable: skin tone (types
 * I-VI), hair style and colour, jacket, T-shirt, trousers.
 */
export const SKIN_TONES = [['I', '#f6d7c3'], ['II', '#eec1a0'], ['III', '#d9a27a'], ['IV', '#b97a52'], ['V', '#8d5a3b'], ['VI', '#5c3a26']]
export const HAIR_STYLES = [['spiky', 'Spiky'], ['short', 'Short'], ['long', 'Long'], ['bun', 'Bun'], ['none', 'None']]
export const HAIR_COLORS = ['#1b1410', '#4a2c1a', '#8b5a2b', '#d8b26a', '#a33b1f', '#b8b8b8']
export const TOP_COLORS = ['#8a3b22', '#1f3a5f', '#2f5d3a', '#4b2a5c', '#c2410c', '#e5e7eb', '#111827']
export const PANTS_COLORS = ['#d9c49a', '#1f2937', '#3b5b8c', '#6b4f3a', '#e5e7eb']
export const DEFAULT_AVATAR = { kind: 'figure', skin: 'III', hair: 'spiky', hairColor: '#1b1410', top: '#8a3b22', shirt: '#30343c', pants: '#d9c49a' }
const OUTLINE = '#2b1a12'
const KEY = 'skinfair.avatar'

export function loadAvatar() {
  try { return { ...DEFAULT_AVATAR, ...JSON.parse(localStorage.getItem(KEY) || '{}') } } catch { return { ...DEFAULT_AVATAR } }
}
export function saveAvatar(a) { try { localStorage.setItem(KEY, JSON.stringify(a)) } catch { /* private mode */ } }

let ramp = null
function toonRamp() {   // three light bands: the cartoon look
  if (ramp) return ramp
  ramp = new THREE.DataTexture(new Uint8Array([110, 110, 110, 255, 190, 190, 190, 255, 255, 255, 255, 255]), 3, 1, THREE.RGBAFormat)
  ramp.minFilter = ramp.magFilter = THREE.NearestFilter
  ramp.needsUpdate = true
  return ramp
}
const toon = (color) => new THREE.MeshToonMaterial({ color, gradientMap: toonRamp() })
const outlineMat = new THREE.MeshBasicMaterial({ color: OUTLINE, side: THREE.BackSide })

/** mesh + a slightly bigger, inside-out dark copy behind it = an ink outline (cheap, no post-processing) */
function inked(geo, mat, width = 0.012) {
  const m = new THREE.Mesh(geo, mat)
  geo.computeBoundingSphere()
  const r = geo.boundingSphere.radius || 0.1
  const o = new THREE.Mesh(geo, outlineMat)
  o.scale.setScalar(1 + width / r)
  o.castShadow = false
  m.add(o)
  return m
}

function capsuleBetween(a, b, r, mat, ink = 0.01) {
  const dir = new THREE.Vector3().subVectors(b, a)
  const len = Math.max(0.001, dir.length())
  const m = inked(new THREE.CapsuleGeometry(r, len, 8, 20), mat, ink)
  m.position.copy(a).addScaledVector(dir, 0.5)
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize())
  return m
}

function blob(mat, pos, scale, ink = 0.01, seg = 32) {
  const m = inked(new THREE.SphereGeometry(1, seg, Math.round(seg / 2)), mat, ink)
  m.position.set(...pos)
  m.scale.set(...scale)
  return m
}

const V = (x, y, z) => new THREE.Vector3(x, y, z)

export function buildAvatar(opts = DEFAULT_AVATAR) {
  const o = { ...DEFAULT_AVATAR, ...opts }
  const skinHex = (SKIN_TONES.find(([k]) => k === o.skin) || SKIN_TONES[2])[1]
  const skin = toon(skinHex)
  const skinShade = toon(new THREE.Color(skinHex).multiplyScalar(0.86))
  const hair = toon(o.hairColor)
  const top = toon(o.top)
  const shirt = toon(o.shirt)
  const pants = toon(o.pants)
  const shoe = toon('#f5f5f4')
  const sole = toon('#d6d3d1')
  const stripe = toon('#2563eb')
  const white = new THREE.MeshBasicMaterial({ color: '#ffffff' })
  const ink = new THREE.MeshBasicMaterial({ color: OUTLINE })
  const iris = toon('#6b4423')
  const g = new THREE.Group()
  g.name = 'avatar'

  // ---- head (big and friendly) ----
  const head = new THREE.Group()
  head.position.set(0, 1.665, -0.035)
  head.scale.setScalar(1.22)
  head.add(blob(skin, [0, 0, 0], [0.122, 0.135, 0.118], 0.008, 48))
  for (const s of [1, -1]) {
    head.add(blob(skin, [s * 0.121, -0.005, 0.0], [0.022, 0.032, 0.016], 0.006, 20))   // ears
    // eyes: white, iris, pupil, sparkle
    head.add(blob(white, [s * 0.043, 0.012, 0.108], [0.026, 0.028, 0.012], 0.0015, 24))
    head.add(blob(iris, [s * 0.041, 0.008, 0.119], [0.015, 0.016, 0.006], 0, 20))
    head.add(blob(ink, [s * 0.041, 0.008, 0.124], [0.008, 0.009, 0.003], 0, 16))
    head.add(blob(white, [s * 0.036, 0.015, 0.127], [0.004, 0.004, 0.002], 0, 10))
    const brow = new THREE.Mesh(new THREE.CapsuleGeometry(0.006, 0.034, 4, 8), hair)
    brow.position.set(s * 0.045, 0.058, 0.108); brow.rotation.z = Math.PI / 2 - s * 0.16
    head.add(brow)
    const blush = new THREE.Mesh(new THREE.CircleGeometry(0.016, 20), new THREE.MeshBasicMaterial({ color: '#f08a7e', transparent: true, opacity: 0.35, depthWrite: false }))
    blush.position.set(s * 0.068, -0.03, 0.105); blush.rotation.y = s * 0.55
    head.add(blush)
  }
  head.add(blob(skinShade, [0, -0.018, 0.124], [0.014, 0.016, 0.012], 0.004, 16))   // nose
  // open smile: dark mouth, upper teeth, tongue
  const mouthMat = new THREE.MeshBasicMaterial({ color: '#5b1414' })
  const mouth = new THREE.Mesh(new THREE.CircleGeometry(0.034, 32, Math.PI, Math.PI), mouthMat)
  mouth.position.set(0, -0.042, 0.117); mouth.rotation.x = -0.18; mouth.scale.set(1, 0.85, 1)
  head.add(mouth)
  const teeth = new THREE.Mesh(new THREE.PlaneGeometry(0.056, 0.01), white)
  teeth.position.set(0, -0.047, 0.1185); teeth.rotation.x = -0.18
  head.add(teeth)
  const tongue = new THREE.Mesh(new THREE.CircleGeometry(0.016, 20, Math.PI, Math.PI), new THREE.MeshBasicMaterial({ color: '#e0706a' }))
  tongue.position.set(0, -0.063, 0.1175); tongue.rotation.x = -0.18
  head.add(tongue)
  const lip = new THREE.Mesh(new THREE.TorusGeometry(0.034, 0.0028, 6, 32, Math.PI), ink)
  lip.rotation.z = Math.PI; lip.position.set(0, -0.042, 0.1172); lip.scale.set(1, 0.85, 1)
  head.add(lip)
  // hair
  if (o.hair !== 'none') {
    const cap = inked(new THREE.SphereGeometry(0.134, 40, 20, 0, Math.PI * 2, 0, Math.PI * 0.46), hair, 0.008)
    cap.position.set(0, 0.014, -0.012); cap.rotation.x = -0.3
    head.add(cap)
    if (o.hair === 'spiky') {
      for (let i = 0; i < 11; i++) {   // swept-up spikes, the front ones leaning forward
        const sp = inked(new THREE.ConeGeometry(0.04, 0.11, 10), hair, 0.006)
        const a = -1 + (i / 10) * 2
        const row = i % 2
        sp.position.set(Math.sin(a) * 0.085, 0.13 - Math.abs(a) * 0.035, 0.035 - row * 0.06)
        sp.rotation.set(-0.35 - row * 0.35, 0, -a * 0.6)
        head.add(sp)
      }
    } else if (o.hair === 'short') {
      const fringe = blob(hair, [0.03, 0.085, 0.07], [0.08, 0.03, 0.05], 0.006, 24)
      fringe.rotation.z = -0.25
      head.add(fringe)
    } else if (o.hair === 'long') {
      head.add(blob(hair, [0, -0.06, -0.06], [0.135, 0.17, 0.09], 0.008, 36))
      for (const s of [1, -1]) head.add(blob(hair, [s * 0.11, -0.07, 0.02], [0.03, 0.12, 0.05], 0.006, 20))
      head.add(blob(hair, [0, 0.09, 0.075], [0.1, 0.03, 0.05], 0.006, 24))
    } else if (o.hair === 'bun') {
      head.add(blob(hair, [0, 0.16, -0.04], [0.055, 0.05, 0.055], 0.006, 24))
      head.add(blob(hair, [0, 0.085, 0.075], [0.095, 0.028, 0.045], 0.006, 24))
    }
  }
  g.add(head)

  // ---- neck, torso: open jacket over a T-shirt ----
  g.add(capsuleBetween(V(0, 1.48, -0.005), V(0, 1.56, -0.005), 0.048, skin, 0.006))
  const profile = [[0.0, 0.85], [0.165, 0.86], [0.172, 0.95], [0.16, 1.06], [0.175, 1.2], [0.19, 1.32], [0.185, 1.4], [0.15, 1.46], [0.08, 1.5], [0.0, 1.51]]
  const torso = inked(new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y - 1.18)), 40), top, 0.01)
  torso.position.set(0, 1.18, 0); torso.scale.set(1.08, 1, 0.72)
  g.add(torso)
  const tee = blob(shirt, [0, 1.24, 0.1], [0.075, 0.24, 0.045], 0.004, 28)
  g.add(tee)
  g.add(blob(shirt, [0, 1.47, 0.045], [0.07, 0.03, 0.05], 0.004, 20))   // T-shirt collar
  for (let i = 0; i < 4; i++) {   // T-shirt check lines
    const l = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.003, 0.003), new THREE.MeshBasicMaterial({ color: '#6b7280' }))
    l.position.set(0, 1.1 + i * 0.075, 0.145 - Math.abs(i - 1.5) * 0.003)
    g.add(l)
  }
  for (const s of [1, -1]) {   // lapels, pockets, buttons
    const lapel = blob(top, [s * 0.075, 1.37, 0.118], [0.03, 0.085, 0.016], 0.005, 16)
    lapel.rotation.z = s * 0.3
    g.add(lapel)
    g.add(blob(top, [s * 0.115, 1.27, 0.125], [0.042, 0.032, 0.01], 0.005, 16))
    g.add(blob(new THREE.MeshBasicMaterial({ color: '#d4a017' }), [s * 0.115, 1.29, 0.137], [0.006, 0.006, 0.004], 0, 10))
  }
  // ---- arms (left waves when the avatar appears) ----
  const arms = []
  for (const s of [1, -1]) {
    const S = V(s * 0.215, 1.375, 0), E = V(s * 0.335, 1.105, 0.005), W = V(s * 0.435, 0.865, 0.04)
    const arm = new THREE.Group()
    arm.position.copy(S)
    const loc = (p) => p.clone().sub(S)
    arm.add(blob(top, [0, 0, 0], [0.07, 0.07, 0.07], 0.008, 24))
    arm.add(capsuleBetween(loc(S), loc(E), 0.056, top, 0.008))
    arm.add(capsuleBetween(loc(E), loc(W), 0.05, top, 0.008))
    arm.add(capsuleBetween(loc(W).add(V(0, 0.02, 0)), loc(W).add(V(s * 0.004, -0.004, 0)), 0.054, top, 0.006))   // cuff
    const hand = blob(skin, loc(W).add(V(s * 0.012, -0.055, 0.01)).toArray(), [0.038, 0.05, 0.026], 0.006, 20)
    arm.add(hand)
    arm.add(blob(skin, loc(W).add(V(-s * 0.012, -0.045, 0.035)).toArray(), [0.012, 0.022, 0.012], 0.004, 12))   // thumb
    arm.userData.side = s
    g.add(arm)
    arms.push(arm)
  }
  // ---- legs: trousers with turn-ups, trainers ----
  g.add(blob(pants, [0, 0.9, 0], [0.17, 0.1, 0.11], 0.008, 28))
  for (const s of [1, -1]) {
    const H = V(s * 0.095, 0.92, 0), K = V(s * 0.1, 0.5, 0.01), A = V(s * 0.1, 0.1, 0)
    g.add(capsuleBetween(H, K, 0.07, pants, 0.008))
    g.add(capsuleBetween(K, A, 0.06, pants, 0.008))
    g.add(capsuleBetween(V(s * 0.1, 0.13, 0), V(s * 0.1, 0.085, 0), 0.074, pants, 0.006))   // turn-up
    const sh = inked(new THREE.CapsuleGeometry(0.052, 0.11, 8, 20), shoe, 0.008)
    sh.rotation.x = Math.PI / 2; sh.position.set(s * 0.1, 0.045, 0.045); sh.scale.set(1.05, 1, 0.75)
    g.add(sh)
    const so = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.018, 0.22), sole)
    so.position.set(s * 0.1, 0.009, 0.045)
    g.add(so)
    const st = new THREE.Mesh(new THREE.BoxGeometry(0.004, 0.022, 0.06), stripe)
    st.position.set(s * 0.155, 0.05, 0.03)
    g.add(st)
  }
  g.traverse((m) => { if (m.isMesh && m.material !== outlineMat) { m.castShadow = true } })

  // idle life: gentle breathing, a wave when it appears, an occasional blink
  let t0 = null
  const eyes = head.children.filter((c) => c.material === white && c.scale.x > 0.02 && c.scale.x < 0.05)
  g.userData.update = (t) => {
    if (t0 === null) t0 = t
    const k = t - t0
    torso.scale.y = 1 + Math.sin(t * 1.6) * 0.008
    head.position.y = 1.665 + Math.sin(t * 1.6) * 0.002
    const left = arms.find((a) => a.userData.side === 1)
    const wave = k < 3.2 ? Math.sin(Math.min(1, k / 0.5) * Math.PI / 2) * (k > 2.6 ? (3.2 - k) / 0.6 : 1) : 0
    left.rotation.z = wave * 2.35
    left.rotation.x = -wave * 0.15
    left.rotation.y = wave * Math.sin(k * 9) * 0.25
    const blink = (t % 4.2) < 0.12 ? 0.15 : 1
    for (const e of eyes) e.scale.y = 0.028 * blink
  }
  g.userData.dispose = () => g.traverse((m) => { if (m.isMesh) { m.geometry.dispose(); if (m.material !== outlineMat) m.material.dispose() } })
  return g
}

// ---------------------------------------------------------------- the 3D figure (default avatar)
let figurePromise = null
/** Loads /models/avatar-figure.glb once, scaled to the app's body size (1.82 m tall, feet at y = 0, facing +z).
 *  Resolves to a Group (a fresh clone each call), or null if it cannot be loaded. */
export function loadFigure() {
  if (!figurePromise) {
    const base = (typeof import.meta !== 'undefined' && import.meta.env?.BASE_URL) || '/'
    figurePromise = import('three/examples/jsm/loaders/GLTFLoader.js').then(({ GLTFLoader }) => new Promise((resolve) => {
      new GLTFLoader().load(`${base}models/avatar-figure.glb`, (gltf) => {
        const fig = gltf.scene
        const box = new THREE.Box3().setFromObject(fig)
        const size = box.getSize(new THREE.Vector3())
        const k = 1.82 / size.y
        fig.scale.setScalar(k)
        const c = box.getCenter(new THREE.Vector3())
        fig.position.set(-c.x * k, -box.min.y * k, -c.z * k)
        fig.traverse((m) => {
          if (!m.isMesh) return
          m.castShadow = true
          const old = [].concat(m.material)
          // clean, slightly glossy finish that keeps the original painted texture
          // the file keeps its paint in the emissive texture (base colour black): use it as the colour map so the
          // figure is lit and shaded like the rest of the scene
          m.material = old.map((mt) => { const tex = mt.map || mt.emissiveMap || null; return new THREE.MeshStandardMaterial({ map: tex,
            color: tex ? 0xffffff : (mt.color || 0xffffff), roughness: 0.6, metalness: 0.0, envMapIntensity: 0.6 }) })
          if (m.material.length === 1) m.material = m.material[0]
          if (m.material.map) m.material.map.colorSpace = THREE.SRGBColorSpace
        })
        const holder = new THREE.Group()
        holder.add(fig)
        resolve(holder)
      }, undefined, () => resolve(null))
    })).catch(() => null)
  }
  return figurePromise.then((g) => (g ? g.clone(true) : null))
}

/** Medical body-scanner effect: a glowing ring that sweeps slowly up and down the figure, with a soft beam. */
export function buildScanner() {
  const g = new THREE.Group()
  const ringMat = new THREE.MeshBasicMaterial({ color: '#5eead4', transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false })
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.006, 8, 96), ringMat)
  ring.rotation.x = Math.PI / 2
  const discMat = new THREE.MeshBasicMaterial({ color: '#22d3ee', transparent: true, opacity: 0.12, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })
  const disc = new THREE.Mesh(new THREE.CircleGeometry(0.42, 64), discMat)
  disc.rotation.x = -Math.PI / 2
  const sweep = new THREE.Group()
  sweep.add(ring, disc)
  g.add(sweep)
  // floor rings
  for (const [r, o] of [[0.5, 0.35], [0.62, 0.18]]) {
    const fr = new THREE.Mesh(new THREE.RingGeometry(r, r + 0.008, 96), new THREE.MeshBasicMaterial({ color: '#2dd4bf', transparent: true, opacity: o, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }))
    fr.rotation.x = -Math.PI / 2; fr.position.y = 0.004
    g.add(fr)
  }
  g.userData.update = (t) => {
    const k = 0.5 - 0.5 * Math.cos(t * 0.9)   // 0..1..0, smooth
    sweep.position.y = 0.05 + k * 1.8
    const pulse = 0.75 + 0.25 * Math.sin(t * 6)
    ringMat.opacity = 0.85 * pulse
    discMat.opacity = 0.1 * pulse
    sweep.scale.setScalar(0.85 + 0.15 * Math.sin(Math.PI * (sweep.position.y / 1.9)))
  }
  return g
}
