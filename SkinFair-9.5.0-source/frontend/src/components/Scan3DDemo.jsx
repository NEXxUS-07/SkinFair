import { useEffect, useState } from 'react'

// 10.1 live "how to" for the 3D skin scan: a phone glides over a spot with a coin beside it and takes a photo at
// each stop, while the caption says what to do. `done` (photos taken so far) moves the highlight to the next stop.
const STEPS = [
  ['Put a coin next to the spot', 'it lets the app measure in millimetres'],
  ['Hold the phone 10-15 cm above', 'spot in the middle, same light each time'],
  ['Move 1-3 cm to the side, tap', 'take 3 to 8 photos in a row'],
]
const STOPS = [-14, -7, 0, 7, 14]

export default function Scan3DDemo({ done = 0, className = '' }) {
  const [t, setT] = useState(0)
  useEffect(() => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return undefined
    const id = setInterval(() => setT((x) => (x + 1) % 9), 900)
    return () => clearInterval(id)
  }, [])
  const step = t < 2 ? 0 : t < 4 ? 1 : 2
  const stop = t < 4 ? 2 : Math.min(t - 4, 4)
  const snap = t >= 4
  return (
    <div className={`s3d-demo relative flex flex-col overflow-hidden rounded-3xl ${className}`} data-testid="scan3d-demo" aria-label="How to take the photos">
      {/* real skin footage (PAD-UFES-20, CC BY 4.0) with a coin beside the mole; the phone shows what its camera sees */}
      <div className="s3d-scene absolute left-0 top-1/2 aspect-square w-full" aria-hidden="true">
        <img src="/demo3d/scene.jpg" alt="" className="h-full w-full" draggable="false" />
        <span className={`s3d-ring absolute left-[76.7%] top-[71.1%] w-[20%] aspect-square rounded-full ${step === 0 ? 's3d-pulse' : 'opacity-0'}`} />
      </div>
      <div className="absolute inset-0 bg-gradient-to-b from-black/10 via-black/5 to-black/75" />
      <div className="relative min-h-[170px] flex-1">
        <div className="s3d-phone absolute left-1/2 top-[7%]" style={{ transform: `translateX(calc(-50% + ${STOPS[stop] * 2.2}%)) rotate(${STOPS[stop] / -5}deg)` }}>
          <div className="s3d-screen">
            {[0, 1, 2, 3, 4].map((i) => <img key={i} src={`/demo3d/f${i}.jpg`} alt="" aria-hidden="true" draggable="false" className={i === stop ? 'on' : ''} />)}
            <i className="s3d-vf" /><b className="s3d-dot" />
            <span className={`s3d-flash ${snap ? 's3d-snap' : ''}`} key={t} />
          </div>
          <span className="s3d-shutter" />
        </div>
        {step === 1 && <span className="s3d-dist absolute left-3 top-[30%] rounded-full bg-black/55 px-2 py-0.5 text-[11px] font-bold text-white backdrop-blur">↕ 10-15 cm</span>}
        <div className="absolute right-3 top-3 flex gap-1 rounded-full bg-black/40 px-1.5 py-1 backdrop-blur">
          {STOPS.map((_, i) => <i key={i} className={`h-1.5 w-1.5 rounded-full ${i < done ? 'bg-emerald-400' : snap && i <= stop ? 'bg-white' : 'bg-white/35'}`} />)}
        </div>
      </div>
      <div className="relative px-4 pb-4">
        <p className="text-[11px] font-extrabold uppercase tracking-[.14em] text-white/60">Step {step + 1} of 3</p>
        <p className="mt-0.5 text-[15px] font-extrabold leading-snug text-white" key={step}><span className="s3d-cap">{STEPS[step][0]}</span></p>
        <p className="text-[12.5px] font-medium text-white/70">{STEPS[step][1]}</p>
      </div>
    </div>
  )
}
