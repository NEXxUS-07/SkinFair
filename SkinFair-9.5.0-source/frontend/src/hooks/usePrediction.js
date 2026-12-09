import { markLocal } from '../utils/live'
import { useCallback, useState } from 'react'
import { errorMessage, historyApi, predictApi } from '../utils/api'
import { enqueue, isOffline } from '../utils/offlineQueue'
import { playTone, vibrate, VIBRATION } from '../utils/sound'

export default function usePrediction() {
  const [result, setResult] = useState(null)
  const [loading, setLoading] = useState(false)
  const [progress, setProgress] = useState(0)
  const [error, setError] = useState(null)

  const predict = useCallback(async (file, meta = {}) => {
    setLoading(true)
    setError(null)
    setResult(null)
    setProgress(0)
    try {
      const data = await predictApi.predict(file, meta, (e) => e.total && setProgress(Math.round((e.loaded / e.total) * 100)))
      markLocal(data?.id)
      setResult(data)
      playTone('done'); vibrate(VIBRATION.message)   // the result is ready
      return data
    } catch (e) {
      // no connection: keep the photo on this device and analyse it automatically when back online
      if (isOffline(e) && typeof indexedDB !== 'undefined') {
        try {
          await enqueue(file, meta)
          setError(null)
          return { queued: true }
        } catch { /* storage blocked: fall through to the error */ }
      }
      setError(errorMessage(e))
      return null
    } finally {
      setLoading(false)
    }
  }, [])

  const save = useCallback(async (notes) => {
    if (!result) return
    const data = await historyApi.save(result.id, { saved: true, notes: notes || undefined })
    setResult(data)
  }, [result])

  const reset = useCallback(() => { setResult(null); setError(null) }, [])
  return { result, loading, progress, error, predict, save, reset, setResult }
}
