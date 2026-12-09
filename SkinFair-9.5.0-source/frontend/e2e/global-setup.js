// Writes the fake camera video for the Android app test before any browser starts.
import QRCode from 'qrcode'
import fs from 'fs'
import { PORT, VIDEO } from '../playwright.config'

/** A Y4M video (the format Chromium's fake camera reads) showing the QR code a SkinFair desktop app would show. */
export function writeQrVideo(file, text) {
  const qr = QRCode.create(text, { errorCorrectionLevel: 'M' })
  const n = qr.modules.size
  const W = 640
  const H = 480
  const scale = Math.floor((H - 80) / (n + 8))
  const size = (n + 8) * scale
  const x0 = Math.floor((W - size) / 2) // whole pixels: a fractional index would silently write nothing
  const y0 = Math.floor((H - size) / 2)
  const Y = Buffer.alloc(W * H, 235)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const mx = Math.floor(x / scale) - 4
      const my = Math.floor(y / scale) - 4
      const dark = mx >= 0 && my >= 0 && mx < n && my < n && qr.modules.get(my, mx)
      Y[(y0 + y) * W + x0 + x] = dark ? 16 : 235
    }
  }
  const UV = Buffer.alloc((W / 2) * (H / 2), 128)
  const frame = Buffer.concat([Buffer.from('FRAME\n'), Y, UV, UV])
  fs.writeFileSync(file, Buffer.concat([Buffer.from(`YUV4MPEG2 W${W} H${H} F10:1 Ip A1:1 C420jpeg\n`), ...Array(10).fill(frame)]))
}


export default async function globalSetup() {
  fs.mkdirSync(VIDEO.replace(/[^/]+$/, ''), { recursive: true })
  writeQrVideo(VIDEO, `skinfair://connect?u=${encodeURIComponent(`http://localhost:${PORT}`)}`)
}
