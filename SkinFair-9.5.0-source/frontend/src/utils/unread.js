import { useEffect, useState } from 'react'
import { chatApi, dmApi } from './api'
import { liveState, useLiveEvent } from './live'

/** Unread messages (direct messages + chats on cases), kept up to date live. */
export function useUnread() {
  const [n, setN] = useState({ dm: 0, cases: 0 })
  const count = () => Promise.all([dmApi.unread().catch(() => ({ unread: 0 })), chatApi.unread().catch(() => ({ unread: 0 }))])
    .then(([a, b]) => setN({ dm: a.unread || 0, cases: b.unread || 0 }))
  // live events keep it current; the timer only while the live link is down
  useEffect(() => { count(); const t = setInterval(() => { if (!document.hidden && liveState() !== 'live') count() }, 60000); return () => clearInterval(t) }, [])
  useLiveEvent(['dm.message', 'dm.deleted', 'case.message', 'appointment.', 'live.reconnected'], () => setTimeout(count, 600))
  // opening a conversation marks it read
  useEffect(() => { const f = () => setTimeout(count, 800); window.addEventListener('skinfair:read', f); return () => window.removeEventListener('skinfair:read', f) }, [])
  return { ...n, total: n.dm + n.cases }
}
