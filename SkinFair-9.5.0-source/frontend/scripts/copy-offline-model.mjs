// Copies the offline quick-check model (EfficientNet, ONNX) into public/ (the ONNX Runtime WebAssembly is bundled by Vite)
// before a build, so they ship with the web app and the Android app without being stored twice in git.
import { copyFileSync, existsSync, mkdirSync, rmSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')
const out = (p) => { mkdirSync(dirname(p), { recursive: true }); return p }
// the phone copies (ml/shrink_onnx.py: weights stored in half precision, maths still in float32; same answer on 1,501
// of the 1,503 test photos, same accuracy) are half the size; the server keeps the originals
const smaller = (f, g) => (existsSync(resolve(root, '..', 'models', 'onnx', g)) ? g : f)
const model = resolve(root, '..', 'models', 'onnx', smaller('effnet.onnx', 'effnet_phone.onnx'))
if (existsSync(model)) copyFileSync(model, out(resolve(root, 'public', 'models', 'effnet.onnx')))
else console.warn('offline model not found (models/onnx/effnet.onnx): the quick check will be unavailable')
// second on-device model (DINOv2, int8): the phone's offline analysis mixes both. The two-output version also describes
// the photo for the everyday-skin-photo check (phone_heads.onnx, ml/train_phone_skin.py); it replaces the lesion-only one.
const onnx = (f) => resolve(root, '..', 'models', 'onnx', f)
const pub = (f) => out(resolve(root, 'public', 'models', f))
if (existsSync(onnx('dino_dual_int8.onnx')) && existsSync(onnx('phone_heads.onnx'))) {
  copyFileSync(onnx('dino_dual_int8.onnx'), pub('dino_dual_int8.onnx'))
  copyFileSync(onnx(smaller('phone_heads.onnx', 'phone_heads_phone.onnx')), pub('phone_heads.onnx'))
  rmSync(pub('dino_int8.onnx'), { force: true })   // same weights, one output less: not shipped twice
} else if (existsSync(onnx('dino_int8.onnx'))) copyFileSync(onnx('dino_int8.onnx'), pub('dino_int8.onnx'))
else console.warn('second offline model not found (models/onnx/dino_int8.onnx): the phone uses EfficientNet alone')
console.log('offline quick-check files copied')
