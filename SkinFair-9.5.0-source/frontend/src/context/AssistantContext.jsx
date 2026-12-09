import { createContext, useContext, useMemo, useState } from 'react'

/** Lets any page publish "the result currently on screen" so the chat assistant can talk about it. */
const AssistantContext = createContext({ context: null, setContext: () => {}, open: false, setOpen: () => {} })

export function AssistantProvider({ children }) {
  const [context, setContext] = useState(null)
  const [open, setOpen] = useState(false)
  const value = useMemo(() => ({ context, setContext, open, setOpen }), [context, open])
  return <AssistantContext.Provider value={value}>{children}</AssistantContext.Provider>
}

export const useAssistant = () => useContext(AssistantContext)

/** Compact, serialisable context from a prediction / screening result. */
export function toAssistantContext(r) {
  if (!r) return null
  if (r.predicted_class) {
    return { predicted_class: r.predicted_class, confidence: r.confidence, all_class_scores: r.all_class_scores, risk_level: r.risk_level }
  }
  if (r.skin_conditions?.length) return { condition: r.skin_conditions[0].name, probability: r.skin_conditions[0].probability }
  return null
}
