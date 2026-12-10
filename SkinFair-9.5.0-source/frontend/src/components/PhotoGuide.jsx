import { Crosshair, Focus, Ruler, Sun, ZapOff } from 'lucide-react'
import { Button, Modal } from './ui'

export const TIPS = [
  [Sun, 'Daylight', 'Near a window, no shadow'],
  [Ruler, '10 cm away', 'About a hand width'],
  [Crosshair, 'Spot in the middle', 'Fill about a third'],
  [Focus, 'Tap to focus', 'Hold still, sharp edges'],
  [ZapOff, 'No flash', 'Avoid glare and shine'],
]
const SEEN = 'sf_photo_guide_seen'

export const guideSeen = () => { try { return localStorage.getItem(SEEN) === '1' } catch { return true } }
const markSeen = () => { try { localStorage.setItem(SEEN, '1') } catch { /* private mode */ } }

/** The five things that make a good skin photo, as small tiles. */
export function PhotoTips({ compact = false }) {
  return (
    <ul className={`grid gap-2 ${compact ? 'grid-cols-5' : 'grid-cols-2 sm:grid-cols-3'}`} data-testid="photo-tips" aria-label="Photo tips">
      {TIPS.map(([Icon, t, s]) => (
        <li key={t} className={`flex ${compact ? 'flex-col items-center text-center' : 'items-center'} gap-2 rounded-xl bg-subtle px-2 py-2`}>
          <span className="flex h-7 w-7 flex-none items-center justify-center rounded-lg bg-accent-soft text-accent"><Icon className="h-4 w-4" /></span>
          <span className="min-w-0">
            <span className="block text-[11px] font-bold leading-tight text-ink">{t}</span>
            {!compact && <span className="block text-[10px] leading-tight text-muted">{s}</span>}
          </span>
        </li>
      ))}
    </ul>
  )
}

/** Shown once before the first photo from the camera: how to take a photo the model can read well. */
export default function PhotoGuide({ open, onClose }) {
  const done = () => { markSeen(); onClose() }
  return (
    <Modal open={open} onClose={done} title="How to take a good photo"
      footer={<Button onClick={done} data-testid="photo-guide-ok">Got it, open the camera</Button>}>
      <div className="mx-auto mb-4 flex aspect-square w-40 items-center justify-center rounded-3xl bg-subtle ring-1 ring-line">
        <div className="relative flex h-24 w-24 items-center justify-center rounded-full border-2 border-dashed border-accent">
          <span className="h-8 w-8 rounded-full bg-amber-900/70" />
          <span className="absolute -bottom-6 text-[10px] font-semibold text-muted">spot in the circle</span>
        </div>
      </div>
      <PhotoTips />
      <p className="mt-3 text-xs text-muted">A sharp, evenly lit photo gives a more reliable result. If the app says the photo is blurry or dark, take it again.</p>
    </Modal>
  )
}
