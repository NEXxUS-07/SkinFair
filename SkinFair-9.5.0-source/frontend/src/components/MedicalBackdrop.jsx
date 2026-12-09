/** Clinical backdrop behind the 3D body: medical-teal light, a fine imaging grid, small medical crosses, a soft
 *  examination platform and a slow heartbeat line. Pure decoration (no pointer events, hidden from screen readers). */
export default function MedicalBackdrop() {
  return (
    <div className="medical-backdrop pointer-events-none absolute inset-0 z-0 overflow-hidden" aria-hidden="true">
      {/* the figure is drawn slightly see-through: keep the middle clean (decoration fades out towards the centre) */}
      <svg className="absolute inset-0 h-full w-full" preserveAspectRatio="none"
        style={{ WebkitMaskImage: 'radial-gradient(ellipse 46% 50% at 50% 50%, transparent 55%, #000 100%)', maskImage: 'radial-gradient(ellipse 46% 50% at 50% 50%, transparent 55%, #000 100%)' }}>
        <defs>
          <pattern id="sf-grid" width="28" height="28" patternUnits="userSpaceOnUse">
            <path d="M28 0H0V28" fill="none" stroke="#5eead4" strokeOpacity="0.07" strokeWidth="1" />
          </pattern>
          <pattern id="sf-cross" width="120" height="120" patternUnits="userSpaceOnUse">
            <path d="M20 14h4v6h6v4h-6v6h-4v-6h-6v-4h6z" fill="#99f6e4" fillOpacity="0.09" />
            <path d="M84 74h3v4.5h4.5v3H87V86h-3v-4.5h-4.5v-3H84z" fill="#99f6e4" fillOpacity="0.07" />
          </pattern>
          <radialGradient id="sf-spot" cx="50%" cy="34%" r="55%">
            <stop offset="0%" stopColor="#ccfbf1" stopOpacity="0.22" />
            <stop offset="55%" stopColor="#14b8a6" stopOpacity="0.05" />
            <stop offset="100%" stopColor="#000" stopOpacity="0" />
          </radialGradient>
          <radialGradient id="sf-floor" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#5eead4" stopOpacity="0.35" />
            <stop offset="100%" stopColor="#5eead4" stopOpacity="0" />
          </radialGradient>
        </defs>
        <rect width="100%" height="100%" fill="url(#sf-grid)" />
        <rect width="100%" height="100%" fill="url(#sf-cross)" />
        <ellipse cx="50%" cy="91%" rx="34%" ry="4.5%" fill="url(#sf-floor)" />
      </svg>
      <svg className="sf-ecg absolute inset-x-0 bottom-[3%] h-10 w-full" viewBox="0 0 400 40" preserveAspectRatio="none">
        <path d="M0 22H120l8-10 8 20 10-30 9 32 7-12h18l6-6 6 6H400" fill="none" stroke="#2dd4bf" strokeOpacity="0.45" strokeWidth="1.6" strokeLinejoin="round" />
      </svg>
      <div className="absolute inset-0 rounded-[28px] ring-1 ring-inset ring-teal-200/10" />
    </div>
  )
}
