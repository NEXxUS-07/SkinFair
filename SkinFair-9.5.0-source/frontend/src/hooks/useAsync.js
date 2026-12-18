import { useCallback, useEffect, useRef, useState } from 'react'
import { errorMessage } from '../utils/api'

/** Small data-fetching hook: {data, loading, error, reload}. Ignores stale responses. */
const CACHE = 'skinfair_cache_'
// Remove legacy persistent copies on upgrade.
try { Object.keys(localStorage).filter(k => k.startsWith(CACHE)).forEach(k => localStorage.removeItem(k)) } catch { /* blocked */ }
const readCache = (k) => { try { const v = k && sessionStorage.getItem(CACHE + k); return v ? JSON.parse(v) : null } catch { return null } }
const writeCache = (k, d) => { try { if (k) sessionStorage.setItem(CACHE + k, JSON.stringify(d)) } catch { /* full or blocked */ } }
/** Remove every saved answer (on sign-out, so the next person never sees the last one's data). */
export const clearAsyncCache = () => { try { Object.keys(sessionStorage).filter((k) => k.startsWith(CACHE)).forEach((k) => sessionStorage.removeItem(k)) } catch { /* ignore */ } }

export default function useAsync(fn, deps = [], cacheKey = '') {
  // with a cache key the last answer shows at once (the home screen opens instantly) while the server is asked
  const [state, setState] = useState(() => { const c = readCache(cacheKey); return { data: c, loading: !c, error: null } })
  const seq = useRef(0)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const run = useCallback(fn, deps)

  const reload = useCallback(() => {
    const id = ++seq.current
    setState((s) => ({ ...s, loading: !s.data, error: null }))
    return run()
      .then((data) => { if (id !== seq.current) return; if (data != null) writeCache(cacheKey, data); setState({ data, loading: false, error: null }) })
      .catch((e) => id === seq.current && setState((s) => ({ ...s, loading: false, error: errorMessage(e) })))
  }, [run, cacheKey])

  useEffect(() => { reload() }, [reload])
  return { ...state, reload, setData: (data) => setState((s) => ({ ...s, data })) }
}
