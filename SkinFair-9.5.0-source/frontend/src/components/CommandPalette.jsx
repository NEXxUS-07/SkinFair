import { useEffect, useMemo, useRef, useState } from 'react'
import { useT } from '../i18n'
import { useNavigate } from 'react-router-dom'
import { CornerDownLeft, LogOut, Moon, Search, Sun } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import { useTheme } from '../context/ThemeContext'
import { ALL_NAV, visibleNav } from './nav'

export default function CommandPalette({ open, onClose }) {
  const nav = useNavigate()
  const { user, logout, can } = useAuth()
  const t = useT()
  const { resolved, toggle } = useTheme()
  const [q, setQ] = useState('')
  const [idx, setIdx] = useState(0)
  const input = useRef(null)

  const items = useMemo(() => {
    const pages = visibleNav(ALL_NAV, user, can)
      .map((i) => ({ id: i.to, label: i.label, hint: i.group, icon: i.icon, run: () => nav(i.to) }))
    const actions = [
      { id: 'theme', label: `Switch to ${resolved === 'dark' ? 'light' : 'dark'} mode`, hint: 'Appearance', icon: resolved === 'dark' ? Sun : Moon, run: toggle },
      { id: 'logout', label: 'Sign out', hint: 'Account', icon: LogOut, run: () => { logout(); nav('/login') } },
    ]
    const all = [...pages, ...actions]
    const s = q.trim().toLowerCase()
    return s ? all.filter((i) => `${i.label} ${i.hint}`.toLowerCase().includes(s)) : all
  }, [q, user, resolved, toggle, logout, nav])

  useEffect(() => { if (open) { setQ(''); setIdx(0); setTimeout(() => input.current?.focus(), 10) } }, [open])
  useEffect(() => setIdx(0), [q])
  if (!open) return null

  const run = (i) => { i?.run(); onClose() }
  const onKey = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setIdx((i) => Math.min(i + 1, items.length - 1)) }
    if (e.key === 'ArrowUp') { e.preventDefault(); setIdx((i) => Math.max(i - 1, 0)) }
    if (e.key === 'Enter') run(items[idx])
    if (e.key === 'Escape') onClose()
  }

  return (
    <div className="no-print fixed inset-0 z-[60] flex items-start justify-center bg-slate-950/50 p-4 pt-[calc(12vh+var(--sat))] backdrop-blur-sm" onClick={onClose}>
      <div className="w-full max-w-lg animate-pop overflow-hidden rounded-2xl border border-line bg-surface shadow-pop" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-3 border-b border-line px-4">
          <Search className="h-4 w-4 text-muted" />
          <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={onKey} placeholder="Search pages and actions…"
            className="h-12 flex-1 bg-transparent text-sm text-ink outline-none placeholder:text-muted" />
          <span className="kbd">ESC</span>
        </div>
        <ul className="max-h-80 overflow-y-auto p-2">
          {items.length === 0 && <li className="px-3 py-8 text-center text-sm text-muted">No results for “{q}”</li>}
          {items.map((i, n) => {
            const Icon = i.icon
            return (
              <li key={i.id}>
                <button onMouseEnter={() => setIdx(n)} onClick={() => run(i)}
                  className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm ${n === idx ? 'bg-accent-soft text-accent' : 'text-ink2'}`}>
                  <Icon className="h-4 w-4" />
                  <span className="flex-1 font-medium">{t(i.label)}</span>
                  <span className="text-xs text-muted">{i.hint}</span>
                  {n === idx && <CornerDownLeft className="h-3.5 w-3.5" />}
                </button>
              </li>
            )
          })}
        </ul>
      </div>
    </div>
  )
}
