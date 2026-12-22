/** Opening the camera reliably on phones, laptops and the desktop app, with clear messages when it fails. */

export const cameraSupported = () => !!navigator.mediaDevices?.getUserMedia

/** The cameras this device has (names appear once camera permission has been given). */
export async function listCameras() {
  try {
    const all = await navigator.mediaDevices.enumerateDevices()
    return all.filter((d) => d.kind === 'videoinput').map((d, i) => ({ id: d.deviceId, label: d.label || `Camera ${i + 1}` }))
  } catch { return [] }
}

/**
 * Open a camera. Tries the preferred settings first (chosen camera or front/back, high resolution) and falls back
 * step by step to "any camera", so a laptop webcam that cannot do 1280×720 or has no "back" camera still works.
 */
export async function openCamera({ deviceId, face = 'environment', width = 1280, height = 720, keepResolution = false } = {}) {
  const s = await openCameraRaw({ deviceId, face, width, height })
  if (keepResolution) return s     // 9.11 photo helper: a still photo needs the full resolution, not a smooth preview
  // laptop webcams often drop to 5–15 frames per second at 720p (USB bandwidth, low light): if this one does,
  // ask for 640×480, which almost every webcam delivers at a smooth 30
  const track = s.getVideoTracks()[0]
  const fps = track?.getSettings?.().frameRate
  if (fps && fps < 20 && (track.getSettings().width || 0) > 640) {
    try { await track.applyConstraints({ width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } }) } catch { /* keep as is */ }
  }
  return s
}

async function openCameraRaw({ deviceId, face, width, height }) {
  if (!cameraSupported()) {
    const e = new Error('no-api'); e.name = 'NoApi'; throw e
  }
  const tries = [
    deviceId ? { deviceId: { exact: deviceId }, width: { ideal: width }, height: { ideal: height }, frameRate: { ideal: 30 } } : null,
    { facingMode: { ideal: face }, width: { ideal: width }, height: { ideal: height }, frameRate: { ideal: 30 } },
    { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } },
    true,
  ].filter(Boolean)
  let last
  for (const video of tries) {
    try {
      return await navigator.mediaDevices.getUserMedia({ video, audio: false })
    } catch (e) {
      last = e
      // permission refused or no camera at all: other settings will not help
      if (e.name === 'NotAllowedError' || e.name === 'SecurityError' || e.name === 'NotFoundError') break
    }
  }
  throw last
}

/** A sentence the user can act on, for any camera error. */
export function cameraError(e) {
  const desktop = !!window.skinfairDesktop
  switch (e?.name) {
    case 'NoApi':
      return 'This screen cannot use a camera. Open SkinFair over https:// (or on this computer), or use the phone app.'
    case 'NotAllowedError':
    case 'SecurityError':
      return desktop
        ? 'Camera access was blocked. Allow camera access for SkinFair in your system settings (privacy / camera), then press Start camera again.'
        : 'Camera permission was denied. Tap the lock or camera icon next to the address, allow the camera, then try again.'
    case 'NotFoundError':
    case 'DevicesNotFoundError':
      return 'No camera was found. Connect a webcam (on Linux check that /dev/video0 exists), or use your phone as the camera.'
    case 'NotReadableError':
    case 'TrackStartError':
    case 'AbortError':
      return 'The camera is busy or could not start. Close other apps that use it (video calls, another browser tab) and try again.'
    case 'OverconstrainedError':
      return 'This camera does not support the requested picture size. Choose another camera from the list.'
    default:
      return `Could not start the camera${e?.message ? `: ${e.message}` : '.'}`
  }
}

/**
 * JPEG of a (small) canvas, fast. canvas.toBlob() may wait for the browser to be idle before encoding (up to a
 * second on a busy page), which makes live video stutter; the synchronous toDataURL encodes a 480 px frame in a
 * couple of milliseconds. Use this for live frames; keep toBlob for one-off full-size photos.
 */
export function jpegBlob(canvas, quality = 0.7) {
  const url = canvas.toDataURL('image/jpeg', quality)
  const bin = atob(url.slice(url.indexOf(',') + 1))
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return new Blob([bytes], { type: 'image/jpeg' })
}
