import BrandIcon from './BrandIcon'

/** 9.12: the big glossy app icon for the welcome and sign-in screens. It floats gently inside a soft blue halo, with
 *  two thin rings that echo the loop, and a light sweep across the glass. Only motion and fading are animated, and it
 *  holds still when the phone is set to reduce motion. */
export default function BrandHeroArt({ className = 'w-[46%]', delay = 0 }) {
  return (
    <div className={`brand-art relative mx-auto aspect-square ${className}`} style={{ animationDelay: `${delay}ms` }} aria-hidden="true">
      <span className="brand-halo absolute -inset-[22%] rounded-full" />
      <svg viewBox="0 0 100 100" className="brand-orbit absolute -inset-[16%] h-[132%] w-[132%] overflow-visible">
        <ellipse cx="50" cy="50" rx="48" ry="30" transform="rotate(-38 50 50)" fill="none" stroke="#fff" strokeOpacity=".14" strokeWidth=".5" />
        <ellipse cx="50" cy="50" rx="44" ry="22" transform="rotate(42 50 50)" fill="none" stroke="#9DB6FF" strokeOpacity=".22" strokeWidth=".5" strokeDasharray="1.5 2.5" />
        <circle className="brand-spark" cx="88" cy="26" r="1.1" fill="#CFE0FF" />
      </svg>
      <div className="brand-float relative h-full w-full overflow-hidden rounded-[22.5%] shadow-[0_28px_60px_-18px_rgba(0,0,0,.9),0_0_0_1px_rgba(255,255,255,.06)]">
        <BrandIcon className="h-full w-full" />
        <span className="brand-sweep pointer-events-none absolute inset-0" />
      </div>
    </div>
  )
}
