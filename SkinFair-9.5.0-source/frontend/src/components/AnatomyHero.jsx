import { useEffect, useRef } from 'react'
import { mountAnatomy, webglOK } from '../three/anatomy'

/** Slowly turning figure used as the sign-in background (not interactive): the avatar in its medical scanner. */
export default function AnatomyHero({ className = '', mode = 'avatar' }) {
  const el = useRef(null)
  useEffect(() => {
    if (!el.current || !webglOK()) return undefined
    let st
    try { st = mountAnatomy(el.current, { interactive: false, autoRotateSpeed: 0.55, cameraPos: [0, 1.0, 4.3], target: [0, 0.95, 0], mode }) } catch { return undefined }
    return () => st.dispose()
  }, [])
  return <div ref={el} aria-hidden="true" className={className} />
}
