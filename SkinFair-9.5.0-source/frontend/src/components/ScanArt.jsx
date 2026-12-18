/** Decorative contour lines, independent of the patient's images or results. */
export default function ScanArt() {
  return (
    <svg aria-hidden="true" viewBox="0 0 460 260" fill="none" className="pointer-events-none absolute right-0 top-1/2 h-full -translate-y-1/2">
      <g transform="translate(285 130)">
        {Array.from({ length: 39 }, (_, i) => (
          <path key={i} d="M-91 -4 C-112 -77 -24 -113 27 -83 S113 -15 78 48 S-76 110 -91 -4Z"
            transform={`rotate(${i * 4}) scale(${0.19 + i * .046})`} stroke="#ff9667" strokeWidth={1.15} vectorEffect="non-scaling-stroke" opacity={1 - i * .021} />
        ))}
        <path stroke="white" strokeWidth="3" strokeLinecap="round" d="M-70 -46v-16q0-8 8-8h16 M46 -70h16q8 0 8 8v16 M70 46v16q0 8-8 8H46 M-46 70h-16q-8 0-8-8V46"/>
        <circle r="7" fill="white"/>
      </g>
    </svg>
  )
}
