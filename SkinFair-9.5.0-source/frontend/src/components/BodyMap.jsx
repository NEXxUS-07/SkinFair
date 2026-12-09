import { useMemo, useState } from 'react'

/** Stylised body map (front/back). Regions are coloured by the highest-risk analysis at that body site,
 *  matching HAM10000 / app "lesion_site" values. Keyboard accessible: each analysed region is focusable. */

const m = (d) => d.replace(/(-?\d+(\.\d+)?),(-?\d+(\.\d+)?)/g, (_, x, __, y) => `${(200 - Number(x)).toFixed(1)},${y}`)
const ARM = 'M58,90 C47,93 43,104 43,118 C42,136 40,154 38,172 C36,192 34,210 31,230 L42,232 C45,212 48,194 50,176 C52,158 55,142 57,126 Z'
const HAND = 'M31,230 C24,240 23,258 30,264 C37,268 44,258 43,244 L42,232 Z'
const LEG = 'M67,226 C64,258 66,290 71,318 C72,342 74,366 77,396 L91,396 C92,368 95,342 97,318 C100,292 101,266 100,252 L76,246 C71,242 68,234 67,226 Z'
const FOOT = 'M77,396 L91,396 C93,402 95,408 94,412 C92,418 72,418 68,413 C68,407 74,402 77,396 Z'
const CHEST = 'M90,78 C80,80 66,82 58,90 C52,96 52,108 56,118 L60,142 L140,142 L144,118 C148,108 148,96 142,90 C134,82 120,80 110,78 Z'
const ABDOMEN = 'M60,142 L140,142 C138,160 134,178 132,196 C131,206 132,214 134,222 L66,222 C68,214 69,206 68,196 C66,178 62,160 60,142 Z'
const PELVIS = 'M66,222 L134,222 C134,232 130,240 124,246 L100,252 L76,246 C70,240 66,232 66,222 Z'
const FACE = 'M80,38 C80,60 90,64 100,64 C110,64 120,60 120,38 C112,30 88,30 80,38 Z'
const EAR = 'M80,34 C73,34 73,50 80,50 Z'
const NECK = 'M91,60 C92,68 91,74 88,79 L112,79 C109,74 108,68 109,60 C103,63 97,63 91,60 Z'
// subtle muscle lines drawn over the regions
export const DETAIL = {
  front: ['M100,84 L100,140', 'M70,118 C82,128 92,128 100,122 C108,128 118,128 130,118', 'M100,150 L100,214', 'M84,160 L116,160',
    'M85,180 L115,180', 'M86,198 L114,198', 'M76,318 C81,322 88,322 94,318', 'M106,318 C112,322 119,322 124,318', 'M44,172 L50,170', 'M156,172 L150,170'],
  back: ['M100,84 L100,214', 'M70,104 C80,116 88,118 96,112', 'M130,104 C120,116 112,118 104,112', 'M80,200 C88,206 112,206 120,200',
    'M76,318 C81,322 88,322 94,318', 'M106,318 C112,322 119,322 124,318'],
}

export const SHAPES = {
  front: [
    { site: 'face', d: FACE },
    { site: 'scalp', d: 'M80,38 C78,12 122,12 120,38 C112,30 88,30 80,38 Z' },
    { site: 'ear', d: EAR }, { site: 'ear', d: m(EAR) },
    { site: 'neck', d: NECK },
    { site: 'chest', d: CHEST }, { site: 'abdomen', d: ABDOMEN }, { site: null, d: PELVIS },
    { site: 'genital', d: 'M92,234 L108,234 L104,250 L96,250 Z' },
    { site: 'upper extremity', d: ARM }, { site: 'upper extremity', d: m(ARM) },
    { site: 'hand', d: HAND }, { site: 'hand', d: m(HAND) },
    { site: 'lower extremity', d: LEG }, { site: 'lower extremity', d: m(LEG) },
    { site: 'foot', d: FOOT }, { site: 'foot', d: m(FOOT) },
  ],
  back: [
    { site: 'scalp', d: 'M80,38 C78,10 122,10 120,38 C120,60 110,64 100,64 C90,64 80,60 80,38 Z' },
    { site: 'ear', d: EAR }, { site: 'ear', d: m(EAR) },
    { site: 'neck', d: NECK },
    { site: 'back', d: `${CHEST} ${ABDOMEN}` }, { site: null, d: PELVIS },
    { site: 'upper extremity', d: ARM }, { site: 'upper extremity', d: m(ARM) },
    { site: 'hand', d: HAND }, { site: 'hand', d: m(HAND) },
    { site: 'lower extremity', d: LEG }, { site: 'lower extremity', d: m(LEG) },
    { site: 'foot', d: FOOT }, { site: 'foot', d: m(FOOT) },
  ],
}
const DOTS = {
  front: { scalp: [[100, 22]], face: [[100, 48]], ear: [[77, 42]], neck: [[100, 70]], chest: [[100, 104]], abdomen: [[100, 172]],
    genital: [[100, 241]], 'upper extremity': [[46, 146], [154, 146]], hand: [[34, 250], [166, 250]],
    'lower extremity': [[84, 286], [116, 286]], foot: [[82, 408], [118, 408]] },
  back: { scalp: [[100, 36]], ear: [[77, 42]], neck: [[100, 70]], back: [[100, 150]], 'upper extremity': [[46, 146], [154, 146]],
    hand: [[34, 250], [166, 250]], 'lower extremity': [[84, 286], [116, 286]], foot: [[82, 408], [118, 408]] },
}
// broader labels used by the dataset map onto drawn regions
const ALIASES = { trunk: { front: ['chest', 'abdomen'], back: ['back'] }, acral: { front: ['hand', 'foot'], back: ['hand', 'foot'] } }
export const RISK_FILL = { low: '#1E9E57', medium: '#E9E46B', high: '#F05252' }
const RANK = { low: 0, medium: 1, high: 2 }

export default function BodyMap({ sites = [], onSelect, selected }) {
  const [view, setView] = useState('front')
  const bySite = useMemo(() => {
    const out = {}
    const add = (s, info) => {
      const cur = out[s]
      out[s] = cur ? { ...cur, count: cur.count + info.count, max_risk: RANK[info.max_risk] > RANK[cur.max_risk] ? info.max_risk : cur.max_risk,
        sources: [...cur.sources, info.site] } : { ...info, sources: [info.site] }
    }
    for (const s of sites) {
      const targets = ALIASES[s.site]?.[view] || [s.site]
      targets.forEach((t) => add(t, s))
    }
    return out
  }, [sites, view])
  const regions = [...new Set(SHAPES[view].map((s) => s.site).filter(Boolean))]

  return (
    <div className="relative flex flex-col items-center">
      <div className="mb-2 inline-flex rounded-full bg-surface p-1 shadow-card ring-1 ring-black/[.03] dark:ring-line" role="group" aria-label="Body view">
        {['front', 'back'].map((v) => (
          <button key={v} onClick={() => setView(v)} aria-pressed={view === v}
            className={`rounded-full px-4 py-1.5 text-sm font-medium capitalize transition ${view === v ? 'bg-ink text-surface' : 'text-muted hover:text-ink'}`}>{v}</button>
        ))}
      </div>
      <svg viewBox="0 0 200 440" className="h-[420px] w-auto max-w-full sm:h-[500px]" role="img"
        aria-label={`Body map, ${view} view: ${regions.filter((r) => bySite[r]).map((r) => `${r} ${bySite[r].count} analyses`).join(', ') || 'no analyses with a body site yet'}`}>
        <defs>
          <radialGradient id="bm-floor" cx="50%" cy="50%" r="50%"><stop offset="0%" stopColor="currentColor" stopOpacity=".18" /><stop offset="100%" stopColor="currentColor" stopOpacity="0" /></radialGradient>
        </defs>
        <ellipse cx="100" cy="418" rx="96" ry="15" fill="url(#bm-floor)" className="text-ink" />
        <ellipse cx="100" cy="418" rx="80" ry="10" className="fill-black/[.04] dark:fill-white/[.04]" />
        {SHAPES[view].map((s, i) => {
          const info = s.site && bySite[s.site]
          const active = selected && info && info.sources.includes(selected)
          return (
            <path key={`${view}-${i}`} d={s.d} fill={info ? RISK_FILL[info.max_risk] : undefined}
              className={`${info ? 'cursor-pointer' : 'fill-[#93A59D] dark:fill-[#3B4B44]'} stroke-frame transition-[filter,opacity] duration-200 hover:brightness-105 ${active ? 'drop-shadow-[0_0_6px_rgba(0,0,0,.25)]' : ''}`}
              strokeWidth="1.6" strokeLinejoin="round"
              onClick={info ? () => onSelect?.(info) : undefined}>
              {s.site && <title>{`${s.site}${info ? ` · ${info.count} analys${info.count === 1 ? 'is' : 'es'} · highest risk ${info.max_risk}` : ''}`}</title>}
            </path>
          )
        })}
        <g className="pointer-events-none stroke-white/40 dark:stroke-black/30" fill="none" strokeWidth="1" strokeLinecap="round">
          {DETAIL[view].map((d, i) => <path key={i} d={d} />)}
        </g>
        {Object.entries(DOTS[view]).flatMap(([site, pts]) => pts.map(([x, y], j) => {
          const info = bySite[site]
          return (
            <g key={`${site}-${j}`} onClick={info ? () => onSelect?.(info) : undefined} className={info ? 'cursor-pointer' : ''}
              tabIndex={info && j === 0 ? 0 : -1} role={info && j === 0 ? 'button' : undefined}
              aria-label={info && j === 0 ? `${site}: ${info.count} analyses, highest risk ${info.max_risk}` : undefined}
              onKeyDown={(e) => info && (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onSelect?.(info))}>
              <circle cx={x} cy={y} r={info ? 5.5 : 3.4} className={info ? 'fill-white' : 'fill-white/80 dark:fill-white/50'} />
              {info && <circle cx={x} cy={y} r={9} fill="none" stroke="#fff" strokeOpacity=".55" strokeWidth="1.4" className="animate-pulse" />}
            </g>
          )
        }))}
      </svg>
      <div className="mt-1 flex flex-wrap justify-center gap-4 text-xs text-muted">
        {Object.entries(RISK_FILL).map(([k, c]) => <span key={k} className="flex items-center gap-1.5 capitalize"><span className="h-2.5 w-2.5 rounded-full" style={{ background: c }} />{k} risk</span>)}
        <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full bg-[#93A59D]" />no analyses</span>
      </div>
    </div>
  )
}
