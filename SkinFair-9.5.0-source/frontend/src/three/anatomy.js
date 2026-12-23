import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { DecalGeometry } from 'three/examples/jsm/geometries/DecalGeometry.js'
import { buildAvatar, buildScanner, loadAvatar, loadFigure } from './avatar'

/**
 * Anatomical 3D figure built entirely in code (no model files): a see-through blue skin over a red muscle layer,
 * with rib cage, sternum, clavicles, abdominal segments and yellow nerves, on a dark-blue stage.
 * Used by the dashboard body map (with lesion markers) and the sign-in screen (as a moving background).
 * Units are metres, feet at y = 0, facing +z.
 */

// ---------- body plan (shared by the skin and muscle layers; k scales thickness, not position) ----------
const TORSO = [[0, 0.84], [0.11, 0.85], [0.16, 0.885], [0.168, 0.95], [0.152, 1.02], [0.142, 1.08], [0.152, 1.15], [0.172, 1.24],
  [0.19, 1.31], [0.205, 1.36], [0.19, 1.405], [0.13, 1.44], [0.07, 1.465], [0, 1.47]]
const TORSO_SX = 1.12
const TORSO_SZ = 0.62

/** Torso radius (before x/z scaling) at height y. */
function torsoR(y) {
  for (let i = 1; i < TORSO.length; i++) {
    const [r0, y0] = TORSO[i - 1]
    const [r1, y1] = TORSO[i]
    if (y >= y0 && y <= y1) return r0 + (r1 - r0) * ((y - y0) / (y1 - y0 || 1))
  }
  return 0
}

const V = (x, y, z) => new THREE.Vector3(x, y, z)
export function armJoints(s) {
  return { S: V(s * 0.215, 1.375, 0), E: V(s * 0.335, 1.105, 0.005), W: V(s * 0.435, 0.865, 0.04) }
}
const LEG = (s) => ({ H: V(s * 0.095, 0.9, 0), K: V(s * 0.105, 0.49, 0.012), A: V(s * 0.1, 0.09, -0.005) })

/** Palm centre, long axis and the across-the-palm axis (pointing away from the body) for side s. */
function handFrame(s) {
  const { E, W } = armJoints(s)
  const d = W.clone().sub(E).normalize()
  const across = V(-d.y, d.x, 0).normalize()
  if (across.x * s < 0) across.negate()
  return { d, across, P: W.clone().addScaledVector(d, 0.058) }
}

function fingers(s) {
  const { d, across, P } = handFrame(s)
  const out = []
  // index … little finger, from the thumb side (outer) to the body side
  ;[[0.022, 0.075, 0.18, 0.0085], [0.007, 0.083, 0.05, 0.0085], [-0.008, 0.078, -0.06, 0.008], [-0.022, 0.063, -0.18, 0.007]].forEach(([o, len, spread, r]) => {
    const base = P.clone().addScaledVector(d, 0.045).addScaledVector(across, o)
    const dir = d.clone().applyAxisAngle(V(0, 0, 1), spread * s * (d.x * s > 0 ? 1 : -1)).normalize()
    out.push({ a: base, b: base.clone().addScaledVector(dir, len), r })
  })
  const tb = P.clone().addScaledVector(across, 0.034).addScaledVector(d, -0.012)
  const tdir = d.clone().addScaledVector(across, 1.15).normalize()
  out.push({ a: tb, b: tb.clone().addScaledVector(tdir, 0.058), r: 0.0095, thumb: true })
  return out
}

function limb(g, mat, a, b, r1, r2, seg = 28) {
  const len = a.distanceTo(b)
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r2, r1, len, seg, 1, true), mat)
  m.position.copy(a).add(b).multiplyScalar(0.5)
  m.quaternion.setFromUnitVectors(V(0, 1, 0), b.clone().sub(a).normalize())
  g.add(m)
  for (const [p, r] of [[a, r1], [b, r2]]) {
    const j = new THREE.Mesh(new THREE.SphereGeometry(r, seg, Math.max(8, seg / 2)), mat)
    j.position.copy(p)
    g.add(j)
  }
}

function ellipsoid(g, mat, pos, scale, seg = 36, rotZ = 0, rotX = 0) {
  const m = new THREE.Mesh(new THREE.SphereGeometry(1, seg, seg / 2), mat)
  m.position.copy(pos)
  m.scale.set(...scale)
  m.rotation.set(rotX, 0, rotZ)
  g.add(m)
  return m
}

function buildLayer(mat, k, headMat = mat) {
  const g = new THREE.Group()
  const torso = new THREE.Mesh(new THREE.LatheGeometry(TORSO.map(([r, y]) => new THREE.Vector2(r * k, y)), 72), mat)
  torso.scale.set(TORSO_SX, 1, TORSO_SZ)
  g.add(torso)
  // chest, shoulders, glutes
  for (const s of [1, -1]) {
    ellipsoid(g, mat, V(s * 0.082, 1.3, 0.07), [0.092 * k, 0.062 * k, 0.045 * k], 32, s * -0.2)
    ellipsoid(g, mat, V(s * 0.105, 1.425, -0.012), [0.1 * k, 0.038 * k, 0.055 * k], 28, s * -0.32) // trapezius
    ellipsoid(g, mat, V(s * 0.228, 1.355, 0), [0.072 * k, 0.082 * k, 0.07 * k], 32, s * 0.35) // deltoid
    ellipsoid(g, mat, V(s * 0.072, 0.9, -0.05), [0.092 * k, 0.095 * k, 0.082 * k], 32)
  }
  // neck and head
  limb(g, mat, V(0, 1.44, -0.005), V(0, 1.565, 0.008), 0.06 * k, 0.052 * k)
  ellipsoid(g, headMat, V(0, 1.665, 0.008), [0.093 * k, 0.12 * k, 0.106 * k], 48)
  ellipsoid(g, headMat, V(0, 1.598, 0.04), [0.064 * k, 0.052 * k, 0.064 * k], 32) // jaw
  for (const s of [1, -1]) ellipsoid(g, headMat, V(s * 0.097, 1.658, 0), [0.014 * k, 0.03 * k, 0.02 * k], 16)
  ellipsoid(g, headMat, V(0, 1.652, 0.106 * k + 0.004), [0.013 * k, 0.026 * k, 0.016 * k], 16) // nose
  // arms and open hands
  for (const s of [1, -1]) {
    const { S, E, W } = armJoints(s)
    limb(g, mat, S, E, 0.052 * k, 0.04 * k)
    ellipsoid(g, mat, S.clone().lerp(E, 0.5).add(V(0, 0, 0.012)), [0.045 * k, 0.1 * k, 0.046 * k], 28, s * 0.42) // biceps
    limb(g, mat, E, W, 0.041 * k, 0.027 * k)
    ellipsoid(g, mat, E.clone().lerp(W, 0.3), [0.042 * k, 0.085 * k, 0.04 * k], 28, s * 0.4) // forearm
    const { d, P } = handFrame(s)
    ellipsoid(g, mat, P, [0.045 * k, 0.052 * k, 0.017 * k], 28, Math.atan2(d.y, d.x) - Math.PI / 2)
    for (const f of fingers(s)) limb(g, mat, f.a, f.b, f.r * k, f.r * 0.85 * k, 12)
  }
  // legs and feet
  for (const s of [1, -1]) {
    const { H, K, A } = LEG(s)
    limb(g, mat, H, K, 0.086 * k, 0.054 * k)
    ellipsoid(g, mat, V(s * 0.1, 0.68, 0.025), [0.072 * k, 0.16 * k, 0.068 * k], 32) // quadriceps
    limb(g, mat, K, A, 0.051 * k, 0.034 * k)
    ellipsoid(g, mat, V(s * 0.1, 0.335, -0.032), [0.046 * k, 0.09 * k, 0.042 * k], 28) // calf
    ellipsoid(g, mat, V(s * 0.1, 0.035, 0.05), [0.041 * k, 0.03 * k, 0.106 * k], 28)
  }
  return g
}

// ---------- materials ----------
function muscleTexture() {
  const c = document.createElement('canvas')
  c.width = 512
  c.height = 256
  const x = c.getContext('2d')
  const gr = x.createLinearGradient(0, 0, 512, 0)
  gr.addColorStop(0, '#a8391f'); gr.addColorStop(0.5, '#c4502c'); gr.addColorStop(1, '#a8391f')
  x.fillStyle = gr
  x.fillRect(0, 0, 512, 256)
  let seed = 7
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 }
  for (let i = 0; i < 260; i++) {
    const px = rnd() * 512
    const dark = rnd() < 0.55
    x.strokeStyle = dark ? `rgba(80,14,6,${0.25 + rnd() * 0.3})` : `rgba(255,170,120,${0.12 + rnd() * 0.22})`
    x.lineWidth = 0.6 + rnd() * 2.2
    x.beginPath()
    for (let y = 0; y <= 256; y += 16) x.lineTo(px + Math.sin(y / 40 + i) * 3, y)
    x.stroke()
  }
  const t = new THREE.CanvasTexture(c)
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  t.repeat.set(3, 1)
  t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 4
  return t
}

function skinMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { uCore: { value: new THREE.Color('#1b5fbf') }, uRim: { value: new THREE.Color('#9fdcff') }, uAlpha: { value: 0.1 } },
    vertexShader: `varying vec3 vN; varying vec3 vV;
      void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform vec3 uCore; uniform vec3 uRim; uniform float uAlpha; varying vec3 vN; varying vec3 vV;
      void main(){ float f = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 1.7);
        gl_FragColor = vec4(mix(uCore, uRim, f) * (1.0 + 0.6 * f), min(0.92, uAlpha + 0.9 * f));
        #include <colorspace_fragment>
      }`,
    transparent: true,
    depthWrite: false,
  })
}

function tube(points, r, mat, closed = false) {
  const curve = new THREE.CatmullRomCurve3(points, closed, 'centripetal')
  return new THREE.Mesh(new THREE.TubeGeometry(curve, Math.max(24, points.length * 12), r, 8, closed), mat)
}

/** Point on the front-ish surface of a limb segment (between muscle and skin). */
function onLimb(a, b, t, r, dir) {
  return a.clone().lerp(b, t).addScaledVector(dir, r)
}

function buildSkeletonAndNerves(boneMat, nerveMat) {
  const g = new THREE.Group()
  const depth = 0.975
  // rib cage: 11 ribs per side, sloping down towards the sternum; the lower ones stop short (floating ribs)
  for (let i = 0; i < 11; i++) {
    const y0 = 1.375 - i * 0.031
    const start = 0.17 + Math.max(0, i - 6) * 0.11
    for (const s of [1, -1]) {
      const pts = []
      for (let j = 0; j <= 14; j++) {
        const th = start + (2.75 - start) * (j / 14)
        const y = y0 - 0.06 * (1 - th / Math.PI) + 0.01
        const r = torsoR(y) * depth
        pts.push(V(s * r * TORSO_SX * Math.sin(th), y, r * TORSO_SZ * Math.cos(th)))
      }
      g.add(tube(pts, 0.0058 - i * 0.00015, boneMat))
    }
  }
  const zf = (y, d = depth) => torsoR(y) * d * TORSO_SZ
  ellipsoid(g, boneMat, V(0, 1.27, zf(1.27) + 0.004), [0.017, 0.105, 0.008], 20)
  // clavicles
  for (const s of [1, -1]) g.add(tube([V(s * 0.02, 1.41, zf(1.41) + 0.004), V(s * 0.1, 1.42, zf(1.41) + 0.012), V(s * 0.2, 1.405, 0.03)], 0.0075, boneMat))
  // abdomen: midline (linea alba) and the three tendinous bands across the rectus muscle
  g.add(tube([V(0, 1.2, zf(1.2, 1) - 0.006), V(0, 1.03, zf(1.03, 1) - 0.006), V(0, 0.9, zf(0.9, 1) + 0.016)], 0.0038, boneMat))
  for (const y of [1.15, 1.08, 1.0]) {
    const pts = [-1, -0.5, 0, 0.5, 1].map((u) => { const x = u * 0.06; return V(x, y + Math.abs(u) * 0.006, zf(y, 1) * Math.cos(Math.asin(Math.min(0.95, Math.abs(x) / (torsoR(y) * TORSO_SX)))) - 0.007) })
    g.add(tube(pts, 0.0028, boneMat))
  }
  // nerves
  for (const s of [1, -1]) {
    const { S, E, W } = armJoints(s)
    const front = V(-s * 0.35, 0, 1).normalize()
    const outer = V(s * 0.7, 0, 0.7).normalize()
    const neck = [V(s * 0.03, 1.545, 0.046), V(s * 0.05, 1.47, 0.07)]
    const arm = [...neck, V(s * 0.13, 1.405, 0.085), onLimb(S, E, 0.08, 0.06, front), onLimb(S, E, 0.5, 0.05, front), onLimb(S, E, 0.95, 0.042, front),
      onLimb(E, W, 0.45, 0.037, front), onLimb(E, W, 0.98, 0.026, V(0, 0, 1))]
    g.add(tube(arm, 0.0048, nerveMat))
    g.add(tube([V(s * 0.16, 1.4, 0.06), onLimb(S, E, 0.3, 0.056, outer), onLimb(S, E, 0.9, 0.044, outer), onLimb(E, W, 0.5, 0.034, outer), onLimb(E, W, 1, 0.026, outer)], 0.0036, nerveMat))
    // fan out over the palm into each finger
    const { P } = handFrame(s)
    for (const f of fingers(s)) {
      g.add(tube([W.clone().add(V(0, 0, 0.026)), P.clone().lerp(f.a, 0.5).add(V(0, 0, 0.018)), f.a.clone().add(V(0, 0, f.r)), f.b.clone().add(V(0, 0, f.r * 0.8))], 0.0022, nerveMat))
    }
    // chest wall and down to the hip
    g.add(tube([V(s * 0.1, 1.415, zf(1.41, 1) - 0.004), V(s * 0.16, 1.3, zf(1.3, 1)), V(s * 0.155, 1.15, zf(1.15, 1)), V(s * 0.12, 1.0, zf(1.0, 1)), V(s * 0.065, 0.9, 0.105)], 0.004, nerveMat))
    g.add(tube([V(s * 0.03, 1.2, zf(1.2, 1)), V(s * 0.11, 1.12, zf(1.12, 1)), V(s * 0.15, 1.05, zf(1.05, 0.98))], 0.0026, nerveMat))
    // leg
    const { H, K, A } = LEG(s)
    const lf = V(-s * 0.3, 0, 1).normalize()
    g.add(tube([V(s * 0.045, 0.9, 0.1), onLimb(H, K, 0.15, 0.085, lf), onLimb(H, K, 0.55, 0.075, lf), onLimb(H, K, 0.98, 0.054, V(0, 0, 1)),
      onLimb(K, A, 0.5, 0.044, V(s * 0.5, 0, 0.86).normalize()), onLimb(K, A, 1, 0.034, V(0, 0, 1)), V(s * 0.1, 0.05, 0.13)], 0.0042, nerveMat))
  }
  g.add(tube([V(0, 1.58, 0.05), V(0, 1.5, 0.062)], 0.004, nerveMat))
  return g
}

function buildFace(eyeMat, irisMat) {
  const g = new THREE.Group()
  for (const s of [1, -1]) {
    ellipsoid(g, eyeMat, V(s * 0.033, 1.676, 0.085), [0.014, 0.011, 0.01], 16)
    ellipsoid(g, irisMat, V(s * 0.033, 1.676, 0.094), [0.0065, 0.0065, 0.003], 12)
  }
  return g
}

// ---------- realistic body (one smooth surface, built offline by ml/build_body_model.py) ----------
let modelPromise = null
/** Loads /models/body.json + body.bin once; resolves to { skin, muscle } BufferGeometries, or null if unavailable. */
export function loadBodyModel() {
  if (!modelPromise) {
    const base = (import.meta.env?.BASE_URL || '/').replace(/\/?$/, '/')
    modelPromise = Promise.all([fetch(`${base}models/body.json`).then((r) => r.json()), fetch(`${base}models/body.bin`).then((r) => r.arrayBuffer())])
      .then(([meta, buf]) => {
        const A = meta.attributes
        const TYPES = { float32: Float32Array, int8: Int8Array, uint8: Uint8Array, uint16: Uint16Array, uint32: Uint32Array }
        // version 2 (ml/pack_body_model.py) stores positions and texture coordinates as 16-bit steps over their range
        const arr = (name, Type) => {
          const a = A[name]
          if (a.type !== 'uint16q') return new (TYPES[a.type] || Type)(buf, a.offset, a.count)
          const q = new Uint16Array(buf, a.offset, a.count)
          const d = a.min.length
          const out = new Float32Array(a.count)
          for (let i = 0; i < a.count; i++) { const k = i % d; out[i] = a.min[k] + q[i] * a.scale[k] }
          return out
        }
        const geo = (name) => {
          const g = new THREE.BufferGeometry()
          g.setAttribute('position', new THREE.BufferAttribute(arr(`${name}_position`, Float32Array), 3))
          g.setAttribute('normal', new THREE.BufferAttribute(arr(`${name}_normal`, Int8Array), 3, true))
          g.setIndex(new THREE.BufferAttribute(arr(`${name}_index`, Uint32Array), 1))
          return g
        }
        const skin = geo('skin')
        { // texture coordinates for the skin detail: wrapped around the body (cylindrical), height along the body
          const pos = skin.getAttribute('position')
          const uv = new Float32Array(pos.count * 2)
          for (let i = 0; i < pos.count; i++) {
            uv[i * 2] = Math.atan2(pos.getX(i), pos.getZ(i)) / (2 * Math.PI) + 0.5
            uv[i * 2 + 1] = pos.getY(i) / 1.8
          }
          skin.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
        }
        const muscle = geo('muscle')
        muscle.setAttribute('uv', new THREE.BufferAttribute(arr('muscle_uv', Float32Array), 2))
        // vertex colour: darker in the grooves between muscles, skin-toned face
        const groove = arr('muscle_groove', Uint8Array)
        const pos = muscle.attributes.position.array
        const col = new Float32Array(groove.length * 3)
        for (let i = 0; i < groove.length; i++) {
          const g = 0.5 + 0.5 * (groove[i] / 255)
          const face = THREE.MathUtils.smoothstep(pos[i * 3 + 1], 1.5, 1.56)
          col[i * 3] = g * (1 + face * 0.35); col[i * 3 + 1] = g * (1 + face * 0.55); col[i * 3 + 2] = g * (1 + face * 0.6)
        }
        muscle.setAttribute('color', new THREE.BufferAttribute(col, 3))
        return { skin, muscle }
      })
      .catch(() => null)
  }
  return modelPromise
}

/**
 * Builds the figure. Returns the root group and a setMode() switch:
 *  'anatomy' = see-through skin over muscles, ribs and nerves (default), 'skin' = natural opaque skin,
 *  'muscle' = muscles without skin, 'xray' = skin outline with ribs and nerves only.
 * The built-in shapes show at once; the smooth realistic body replaces them when /models/body.bin has loaded.
 */
/** Skin detail made in code: soft colour variation (freckles, redness) and fine pores for the bump map. */
function skinTextures() {
  const n = 512
  const col = document.createElement('canvas'); col.width = col.height = n
  const g = col.getContext('2d')
  g.fillStyle = '#c98d6e'; g.fillRect(0, 0, n, n)
  let seed = 7
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 }
  for (let i = 0; i < 900; i++) {   // blotchy warm / cool variation
    const x = rnd() * n, y = rnd() * n, r = 8 + rnd() * 40
    const grd = g.createRadialGradient(x, y, 0, x, y, r)
    const c = rnd() < 0.5 ? '186,104,84' : '214,160,128'
    grd.addColorStop(0, `rgba(${c},${0.05 + rnd() * 0.08})`); grd.addColorStop(1, `rgba(${c},0)`)
    g.fillStyle = grd; g.fillRect(x - r, y - r, r * 2, r * 2)
  }
  for (let i = 0; i < 260; i++) { g.fillStyle = `rgba(120,66,44,${0.08 + rnd() * 0.12})`; g.beginPath(); g.arc(rnd() * n, rnd() * n, 0.6 + rnd() * 1.6, 0, 7); g.fill() }
  const bump = document.createElement('canvas'); bump.width = bump.height = n
  const b = bump.getContext('2d')
  b.fillStyle = '#808080'; b.fillRect(0, 0, n, n)
  for (let i = 0; i < 14000; i++) { const v = 60 + rnd() * 70; b.fillStyle = `rgb(${v},${v},${v})`; b.fillRect(rnd() * n, rnd() * n, 1.2, 1.2) }
  const mk = (c, srgb) => { const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(3, 6); if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t }
  return { map: mk(col, true), bump: mk(bump, false) }
}

export function buildAnatomy(initialMode = 'anatomy') {
  const tex = muscleTexture()
  const muscle = new THREE.MeshStandardMaterial({ map: tex, bumpMap: tex, bumpScale: 2, roughness: 0.42, metalness: 0.05, emissive: new THREE.Color('#2a0904') })
  const head = new THREE.MeshStandardMaterial({ map: tex, bumpMap: tex, bumpScale: 0.6, color: new THREE.Color('#f2b59a'), roughness: 0.5, emissive: new THREE.Color('#2a0904') })
  const bone = new THREE.MeshStandardMaterial({ color: '#efe3cf', roughness: 0.35, emissive: new THREE.Color('#3a3226') })
  const nerve = new THREE.MeshStandardMaterial({ color: '#ffc531', roughness: 0.3, emissive: new THREE.Color('#a86a00'), emissiveIntensity: 0.55 })
  const skinMat = skinMaterial()
  // realistic skin: colour variation and pores, soft velvet sheen (light scattering in skin), a faint oily sheen
  const st = skinTextures()
  const natural = new THREE.MeshPhysicalMaterial({ color: '#ffffff', map: st.map, bumpMap: st.bump, bumpScale: 0.35, roughness: 0.52,
    sheen: 0.9, sheenColor: new THREE.Color('#ffb59a'), sheenRoughness: 0.45, clearcoat: 0.12, clearcoatRoughness: 0.55, ior: 1.4,
    specularIntensity: 0.55, specularColor: new THREE.Color('#ffe6d8') })
  const root = new THREE.Group()
  const muscleLayer = new THREE.Group()
  const shell = new THREE.Group()
  const solid = new THREE.Group()
  const inner = new THREE.Group()
  muscleLayer.add(buildLayer(muscle, 0.92, head))
  inner.add(buildSkeletonAndNerves(bone, nerve), buildFace(new THREE.MeshStandardMaterial({ color: '#f4f1ea', roughness: 0.2 }), new THREE.MeshStandardMaterial({ color: '#2a2018', roughness: 0.2 })))
  shell.add(buildLayer(skinMat, 1))
  solid.add(buildLayer(natural, 1))
  shell.traverse((o) => { if (o.isMesh) o.renderOrder = 2 })
  // avatar view: the 3D figure (default) or the customisable cartoon, inside a medical body scanner
  const avatarRoot = new THREE.Group()
  const scanner = buildScanner()
  let avatar = buildAvatar(loadAvatar())
  let figure = null
  let wantFigure = loadAvatar().kind !== 'cartoon'
  avatarRoot.add(avatar, scanner)
  root.add(muscleLayer, inner, shell, solid, avatarRoot)
  let mode = initialMode
  let fade = null   // fade-in of the figure once it has loaded (no flash of another body first)
  const showFigure = () => {
    if (!wantFigure || figure) { if (figure) { figure.visible = wantFigure; avatar.visible = !wantFigure } return }
    avatar.visible = false   // while the figure loads only the scanner shows
    loadFigure().then((f) => {
      if (!f) { avatar.visible = true; return }   // could not load: the cartoon instead
      figure = f
      const mats = []
      figure.traverse((m) => { if (m.isMesh) { m.castShadow = true; [].concat(m.material).forEach((mt) => { mt.transparent = true; mt.opacity = 0; mats.push(mt) }) } })
      avatarRoot.add(figure)
      figure.visible = wantFigure
      avatar.visible = !wantFigure
      fade = { mats, t: 0 }
    })
  }
  const setMode = (m) => {
    mode = m
    muscleLayer.visible = m === 'anatomy' || m === 'muscle'
    inner.visible = m !== 'skin' && m !== 'avatar'
    shell.visible = m === 'anatomy' || m === 'xray'
    solid.visible = m === 'skin'
    avatarRoot.visible = m === 'avatar'
    if (m === 'avatar') showFigure()
    else root.userData.needBody?.()   // the realistic body is downloaded only when a layer needs it
    root.userData.onMode?.(m)
  }
  const setAvatar = (opts) => {
    wantFigure = opts.kind !== 'cartoon'
    avatarRoot.remove(avatar)
    avatar.userData.dispose()
    avatar = buildAvatar(opts)
    avatarRoot.add(avatar)
    avatar.visible = !(wantFigure && figure)
    if (figure) figure.visible = wantFigure
    else if (mode === 'avatar') showFigure()
  }
  root.userData.avatarUpdate = (t) => {
    if (!avatarRoot.visible) return
    if (avatar.visible) avatar.userData.update(t)
    if (figure?.visible) { figure.position.y = Math.sin(t * 1.6) * 0.006; figure.scale.y = 1 + Math.sin(t * 1.6) * 0.004 }
    if (fade) {
      fade.t = Math.min(1, fade.t + 0.04)
      for (const mt of fade.mats) { mt.opacity = fade.t; if (fade.t === 1) mt.transparent = false }
      if (fade.t === 1) fade = null
    }
    scanner.userData.update(t)
  }
  let bodyRequested = false
  const needBody = () => {
    if (bodyRequested) return
    bodyRequested = true
    loadBodyModel().then(applyBody)
  }
  const applyBody = (model) => {
    if (!model) return
    const swap = (group, mesh) => {
      group.children.forEach((c) => c.traverse((o) => o.geometry?.dispose?.()))
      group.clear()
      group.add(mesh)
    }
    const muscleMat = new THREE.MeshStandardMaterial({ map: tex, bumpMap: tex, bumpScale: 1.6, vertexColors: true, roughness: 0.48, metalness: 0.04, emissive: new THREE.Color('#240703') })
    swap(muscleLayer, new THREE.Mesh(model.muscle, muscleMat))
    const sh = new THREE.Mesh(model.skin, skinMat)
    sh.renderOrder = 2
    swap(shell, sh)
    const solidMesh = new THREE.Mesh(model.skin, natural)
    swap(solid, solidMesh)
    root.userData.realistic = true
    root.userData.skinMesh = solidMesh
    root.userData.onSkin?.(solidMesh)
  }
  root.userData.needBody = needBody
  setMode(mode)
  return { root, setMode, setAvatar, getMode: () => mode }
}

// ---------- stage ----------
function glowRing() {
  const c = document.createElement('canvas')
  c.width = c.height = 256
  const x = c.getContext('2d')
  const gr = x.createRadialGradient(128, 128, 0, 128, 128, 128)
  gr.addColorStop(0, 'rgba(120,200,255,0.55)')
  gr.addColorStop(0.35, 'rgba(60,140,255,0.25)')
  gr.addColorStop(0.7, 'rgba(40,110,255,0.08)')
  gr.addColorStop(1, 'rgba(0,0,0,0)')
  x.fillStyle = gr
  x.fillRect(0, 0, 256, 256)
  const m = new THREE.Mesh(new THREE.PlaneGeometry(1.3, 1.3), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }))
  m.rotation.x = -Math.PI / 2
  m.position.y = 0.002
  return m
}

/** A soft round shadow under the figure (phones: instead of real-time shadows). */
function softShadow() {
  const c = document.createElement('canvas')
  c.width = c.height = 128
  const x = c.getContext('2d')
  const gr = x.createRadialGradient(64, 64, 0, 64, 64, 64)
  gr.addColorStop(0, 'rgba(0,20,30,0.38)')
  gr.addColorStop(0.55, 'rgba(0,20,30,0.16)')
  gr.addColorStop(1, 'rgba(0,20,30,0)')
  x.fillStyle = gr
  x.fillRect(0, 0, 128, 128)
  return new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false })
}

function dust() {
  const n = 220
  const pos = new Float32Array(n * 3)
  let seed = 3
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 }
  for (let i = 0; i < n; i++) { pos[i * 3] = (rnd() - 0.5) * 3; pos[i * 3 + 1] = rnd() * 2.4; pos[i * 3 + 2] = (rnd() - 0.5) * 3 }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  return new THREE.Points(geo, new THREE.PointsMaterial({ color: '#7cc4ff', size: 0.012, transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending }))
}

export { STAGE_BG } from './stage'

export function webglOK() {
  try { const c = document.createElement('canvas'); return !!(window.WebGLRenderingContext && (c.getContext('webgl2') || c.getContext('webgl'))) } catch { return false }
}

/**
 * Mount the anatomy stage into `el`. Options: interactive (drag/zoom), autoRotateSpeed, camera {pos, target}.
 * Returns { scene, camera, renderer, controls, markers, turn(view), dispose() }.
 */
export function mountAnatomy(el, { interactive = true, autoRotateSpeed = 0.7, cameraPos = [0, 1.05, 4.1], target = [0, 0.92, 0], onFrame, mode = 'anatomy' } = {}) {
  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 30)
  camera.position.set(...cameraPos)
  // phones: a lower drawing resolution keeps 60 fps (the screen is small, so it looks the same); dense phone
  // screens need no edge smoothing, which is expensive for a phone's graphics chip
  const phone = !!window.matchMedia?.('(pointer: coarse)').matches
  const renderer = new THREE.WebGLRenderer({ antialias: !(phone && (window.devicePixelRatio || 1) >= 2), alpha: true, powerPreference: 'high-performance' })
  const maxDpr = Math.min(window.devicePixelRatio || 1, phone ? 1.25 : 2)
  let dpr = maxDpr
  renderer.setPixelRatio(dpr)
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.05
  // phones: no real-time shadows (a soft painted shadow under the feet looks the same and costs nothing)
  renderer.shadowMap.enabled = !phone
  renderer.shadowMap.type = THREE.PCFSoftShadowMap
  el.appendChild(renderer.domElement)
  renderer.domElement.style.touchAction = interactive ? 'pan-y' : 'auto'
  renderer.domElement.style.display = 'block'

  const { root: body, setMode, setAvatar } = buildAnatomy(mode)
  scene.add(body, glowRing())
  // studio image-based lighting: soft reflections and realistic shading on every material (made in code, no files)
  const pmrem = new THREE.PMREMGenerator(renderer)
  const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture
  scene.environment = envTex
  if ('environmentIntensity' in scene) scene.environmentIntensity = 0.55
  body.traverse((o) => { if (o.isMesh) { o.castShadow = !phone; o.receiveShadow = !phone } })
  const floor = new THREE.Mesh(new THREE.CircleGeometry(phone ? 0.55 : 1.1, 48), phone ? softShadow() : new THREE.ShadowMaterial({ opacity: 0.28 }))
  floor.rotation.x = -Math.PI / 2
  floor.position.y = 0.001
  floor.receiveShadow = true
  scene.add(floor)
  const particles = dust()
  if (!phone) scene.add(particles)   // floating dust: desktop only

  const hemi = new THREE.HemisphereLight(0xa8d0ff, 0x1a0e18, 1.0)
  scene.add(hemi)
  const key = new THREE.DirectionalLight(0xffe4cc, 2.3)
  key.position.set(1.4, 2.8, 2.6)
  key.castShadow = !phone
  key.shadow.mapSize.set(phone ? 512 : 1024, phone ? 512 : 1024)
  key.shadow.camera.near = 0.5; key.shadow.camera.far = 8
  key.shadow.camera.left = -1.2; key.shadow.camera.right = 1.2; key.shadow.camera.top = 2.2; key.shadow.camera.bottom = -0.2
  key.shadow.radius = 4; key.shadow.bias = -0.0005
  const rim = new THREE.DirectionalLight(0x4aa8ff, 3.2)
  rim.position.set(-2.2, 2.2, -2.4)
  const rim2 = new THREE.DirectionalLight(0x6fb8ff, 1.6)
  rim2.position.set(2.4, 1.2, -2)
  const fill = new THREE.DirectionalLight(0xffffff, 0.55)
  fill.position.set(-2, 1, 2)
  scene.add(key, rim, rim2, fill)

  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  const controls = new OrbitControls(camera, renderer.domElement)
  controls.target.set(...target)
  controls.enabled = interactive
  controls.enablePan = false
  controls.enableZoom = interactive
  controls.minDistance = 1.0
  controls.maxDistance = 5.5
  controls.minPolarAngle = Math.PI * 0.3
  controls.maxPolarAngle = Math.PI * 0.62
  controls.enableDamping = true
  controls.autoRotate = !reduced && autoRotateSpeed > 0
  controls.autoRotateSpeed = autoRotateSpeed
  controls.addEventListener('start', () => { controls.autoRotate = false })
  // phones: full frame rate only while touched or moving; 30 fps while turning by itself (for 8 s), then 15 fps
  // (the breathing avatar) or nothing at all when still. Keeps the phone cool and the rest of the app smooth.
  let touching = false
  let lastInput = performance.now()
  let lastDraw = 0
  const born = performance.now()
  controls.addEventListener('start', () => { touching = true; lastInput = performance.now() })
  controls.addEventListener('end', () => { touching = false; lastInput = performance.now() })

  const markers = new THREE.Group()
  scene.add(markers)

  const size = () => {
    const w = el.clientWidth || 300
    const h = el.clientHeight || 460
    renderer.setSize(w, h)
    camera.aspect = w / h
    camera.updateProjectionMatrix()
  }
  size()
  const ro = new ResizeObserver(size)
  ro.observe(el)

  let raf = 0
  let turnTo = null
  const stepHooks = []
  const clock = new THREE.Clock()
  // smoothness: draw only while visible on screen and the app is in front; motion is time-based (same speed at
  // any frame rate, no stutter); slow devices get a lower resolution automatically instead of dropping frames
  let onScreen = true
  let running = false
  let slow = 0
  let fast = 0
  let avg = 16
  const adapt = (dtMs) => {
    avg = avg * 0.92 + Math.min(dtMs, 100) * 0.08
    // counted in milliseconds (10.0), so 120 Hz screens wait as long as 60 Hz ones before changing quality
    const ms = Math.min(dtMs, 100)
    if (avg > 24) { slow += ms; fast = 0 } else if (avg < 14) { fast += ms; slow = 0 } else { slow = 0; fast = 0 }
    if (slow > 1500 && dpr > 1) {            // about 1.5 s below 40 fps: step the resolution down
      dpr = Math.max(1, +(dpr - 0.25).toFixed(2)); renderer.setPixelRatio(dpr); size(); slow = 0; avg = 16
    } else if (slow > 1500 && renderer.shadowMap.enabled) {
      renderer.shadowMap.enabled = false; key.castShadow = false; slow = 0; avg = 16
    } else if (fast > 10000 && dpr < maxDpr) { // 10 s of easy 60 fps: try a step up again
      dpr = Math.min(maxDpr, +(dpr + 0.25).toFixed(2)); renderer.setPixelRatio(dpr); size(); fast = 0
    }
  }
  const ease = (rate, dt) => 1 - Math.pow(1 - rate, dt * 60)   // per-frame rate at 60 fps -> any frame rate
  const tick = () => {
    raf = requestAnimationFrame(tick)
    if (phone) {
      const now = performance.now()
      if (controls.autoRotate && now - born > 8000) controls.autoRotate = false
      const busy = touching || turnTo !== null || fly || now - lastInput < 1200
      const gap = busy ? 0 : controls.autoRotate ? 32 : body.userData.avatarUpdate ? 64 : 250
      if (now - lastDraw < gap) return
      lastDraw = now
    }
    const dt = Math.min(clock.getDelta(), 0.1)
    const t = clock.elapsedTime
    adapt(dt * 1000)
    for (const h of stepHooks) h(dt)
    particles.rotation.y = t * 0.03
    body.userData.avatarUpdate?.(t)
    onFrame?.(t)
    if (turnTo !== null) {
      const off = camera.position.clone().sub(controls.target)
      const r = Math.hypot(off.x, off.z)
      const cur = Math.atan2(off.x, off.z)
      let d = turnTo - cur
      d = Math.atan2(Math.sin(d), Math.cos(d))
      const next = Math.abs(d) < 0.01 ? turnTo : cur + d * ease(0.12, dt)
      camera.position.x = controls.target.x + r * Math.sin(next)
      camera.position.z = controls.target.z + r * Math.cos(next)
      if (Math.abs(d) < 0.01) turnTo = null
    }
    controls.update(dt)
    renderer.render(scene, camera)
  }
  const start = () => { if (!running && onScreen && document.visibilityState !== 'hidden') { running = true; clock.getDelta(); raf = requestAnimationFrame(tick) } }
  const stop = () => { if (running) { running = false; cancelAnimationFrame(raf) } }
  const io = 'IntersectionObserver' in window ? new IntersectionObserver(([e]) => { onScreen = e.isIntersecting; if (onScreen) start(); else stop() }) : null
  io?.observe(el)
  const onVis = () => { if (document.visibilityState === 'hidden') stop(); else start() }
  document.addEventListener('visibilitychange', onVis)
  renderer.render(scene, camera)
  start()

  // smooth camera moves: focus(point) flies to a body area, focus(null) returns to the whole body
  const home = { target: controls.target.clone(), dist: camera.position.distanceTo(controls.target) }
  let fly = null
  const focus = (p) => {
    controls.autoRotate = false
    const tgt = p ? new THREE.Vector3(...p) : home.target.clone()
    const dist = p ? 1.25 : home.dist
    const dir = camera.position.clone().sub(controls.target).normalize()
    if (p) { // look at the marked side of the body
      const side = new THREE.Vector3(p[0], 0, p[2]).normalize()
      if (side.lengthSq() > 0.01) dir.lerp(new THREE.Vector3(side.x * 0.6, 0.15, side.z + (side.z >= 0 ? 0.4 : -0.4)).normalize(), 0.85).normalize()
    }
    fly = { tgt, pos: tgt.clone().addScaledVector(dir, dist), t: 0 }
  }
  controls.addEventListener('start', () => { fly = null })
  const flyStep = (dt = 1 / 60) => {
    if (!fly) return
    fly.t = Math.min(1, fly.t + 0.045 * dt * 60)
    const k = fly.t * fly.t * (3 - 2 * fly.t)
    controls.target.lerp(fly.tgt, 1 - Math.pow(1 - k * 0.25, dt * 60))
    camera.position.lerp(fly.pos, 1 - Math.pow(1 - k * 0.25, dt * 60))
    if (fly.t >= 1 && camera.position.distanceTo(fly.pos) < 0.005) fly = null
  }
  stepHooks.push(flyStep)

  // the user's profile photo on the face: a decal projected onto the realistic skin surface, feathered at the edge
  let face = null
  let faceUrl = null
  const clearFace = () => {
    if (!face) return
    body.remove(face)
    face.geometry.dispose(); face.material.map?.dispose(); face.material.dispose()
    face = null
  }
  const buildFace = (img, skinMesh) => {
    const W = 256, H = 320
    const c = document.createElement('canvas')
    c.width = W; c.height = H
    const g = c.getContext('2d')
    const s = Math.max(W / img.width, H / img.height)   // cover-crop, centred, slightly above centre (faces sit high)
    g.drawImage(img, (W - img.width * s) / 2, (H - img.height * s) * 0.4, img.width * s, img.height * s)
    g.globalCompositeOperation = 'destination-in'
    g.save(); g.translate(W / 2, H / 2); g.scale(1, H / W)
    const grad = g.createRadialGradient(0, 0, W * 0.3, 0, 0, W / 2)
    grad.addColorStop(0, 'rgba(0,0,0,1)'); grad.addColorStop(1, 'rgba(0,0,0,0)')
    g.fillStyle = grad
    g.beginPath(); g.arc(0, 0, W / 2, 0, Math.PI * 2); g.fill(); g.restore()
    const tex = new THREE.CanvasTexture(c)
    tex.colorSpace = THREE.SRGBColorSpace
    tex.anisotropy = 4
    const mat = new THREE.MeshStandardMaterial({ map: tex, transparent: true, roughness: 0.55, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -4 })
    skinMesh.updateMatrixWorld(true)
    const geo = new DecalGeometry(skinMesh, new THREE.Vector3(0, 1.655, 0.13), new THREE.Euler(0, 0, 0), new THREE.Vector3(0.135, 0.17, 0.14))
    clearFace()
    face = new THREE.Mesh(geo, mat)
    face.renderOrder = 3
    face.visible = body.userData.mode === 'skin'
    body.add(face)
  }
  // the cartoon avatar gets warm, neutral studio light (the blue rim lights would wash out its colours)
  const lightsFor = (m) => {
    const a = m === 'avatar'
    hemi.color.set(a ? 0xffffff : 0xa8d0ff); hemi.groundColor.set(a ? 0x8a6f60 : 0x1a0e18); hemi.intensity = a ? 1.5 : 1.0
    key.color.set(a ? 0xfff1e6 : 0xffe4cc); key.intensity = a ? 2.2 : 2.3
    rim.intensity = a ? 0.35 : 3.2; rim2.intensity = a ? 0.25 : 1.6; fill.intensity = a ? 0.9 : 0.55
    if ('environmentIntensity' in scene) scene.environmentIntensity = a ? 0.2 : 0.55
  }
  body.userData.onMode = (m) => { body.userData.mode = m; lightsFor(m); if (face) face.visible = m === 'skin' }
  body.userData.onMode(mode)   // right lights from the first frame
  const setFace = (url) => {
    faceUrl = url || null
    if (!faceUrl) { clearFace(); return }
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => {
      if (faceUrl !== url) return
      const apply = (mesh) => { if (faceUrl === url) buildFace(img, mesh) }
      if (body.userData.skinMesh) apply(body.userData.skinMesh)
      else body.userData.onSkin = apply
    }
    img.src = url
  }

  return {
    scene, camera, renderer, controls, markers, body, setMode, focus, setFace, setAvatar,
    turn: (v) => { controls.autoRotate = false; fly = null; turnTo = v === 'back' ? Math.PI : 0 },
    dispose: () => {
      stop()
      io?.disconnect()
      document.removeEventListener('visibilitychange', onVis)
      ro.disconnect()
      controls.dispose()
      envTex.dispose(); pmrem.dispose()
      scene.traverse((o) => { o.geometry?.dispose?.(); if (o.material) [].concat(o.material).forEach((m) => { m.map?.dispose?.(); m.dispose?.() }) })
      renderer.dispose()
      if (renderer.domElement.parentNode === el) el.removeChild(renderer.domElement)
    },
  }
}
