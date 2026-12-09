import { useEffect, useRef, useState } from 'react'

/** Draws its children only once they are about to scroll into view (the 3D body, charts): the first screen opens
 *  faster, and nothing heavy runs for parts nobody looked at. Stays drawn after that. */
export default function InView({ children, className = '', placeholder = null, margin = '240px' }) {
  const ref = useRef(null)
  const [seen, setSeen] = useState(() => typeof IntersectionObserver === 'undefined')
  useEffect(() => {
    if (seen || !ref.current) return undefined
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { setSeen(true); io.disconnect() } }, { rootMargin: margin })
    io.observe(ref.current)
    return () => io.disconnect()
  }, [seen, margin])
  return <div ref={ref} className={className}>{seen ? children : placeholder}</div>
}
