import { feel } from '../utils/feel'
import { createContext, useCallback, useContext, useMemo, useState } from 'react'
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react'

const ToastContext = createContext(null)
const ICON = { success: CheckCircle2, error: AlertCircle, info: Info }
const TONE = { success: 'text-emerald-500', error: 'text-red-500', info: 'text-accent' }

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([])
  const dismiss = useCallback((id) => setToasts((t) => t.filter((x) => x.id !== id)), [])
  const push = useCallback((type, title, text, opt) => {
    const id = Math.random().toString(36).slice(2)
    setToasts((t) => [...t.slice(-3), { id, type, title, text, action: opt?.action }])
    if (type === 'success') feel.success(); else if (type === 'error') feel.error()   // 10.0 haptics + sound
    setTimeout(() => dismiss(id), opt?.action ? 7000 : 4500)
  }, [dismiss])
  const api = useMemo(() => ({
    success: (t, x, o) => push('success', t, x, o), error: (t, x, o) => push('error', t, x, o), info: (t, x, o) => push('info', t, x, o),
  }), [push])

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div className="toast-stack no-print pointer-events-none fixed bottom-4 right-4 z-[70] flex w-[calc(100%-2rem)] max-w-sm flex-col gap-2" role="status" aria-live="polite">
        {toasts.map((t) => {
          const Icon = ICON[t.type]
          return (
            <div key={t.id} className="pointer-events-auto flex animate-pop items-start gap-3 rounded-2xl border border-line bg-surface p-3.5 shadow-pop">
              <Icon className={`mt-0.5 h-5 w-5 flex-none ${TONE[t.type]}`} />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-ink">{t.title}</p>
                {t.text && <p className="mt-0.5 text-[13px] text-muted">{t.text}</p>}
                {t.action && <button type="button" onClick={() => { dismiss(t.id); t.action.onClick() }} className="mt-1 text-[13px] font-extrabold text-accent">{t.action.label}</button>}
              </div>
              <button onClick={() => dismiss(t.id)} className="rounded p-0.5 text-muted hover:text-ink" aria-label="Dismiss"><X className="h-4 w-4" /></button>
            </div>
          )
        })}
      </div>
    </ToastContext.Provider>
  )
}

export const useToast = () => useContext(ToastContext)
