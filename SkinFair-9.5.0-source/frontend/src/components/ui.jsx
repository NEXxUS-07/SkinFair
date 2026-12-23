import { createPortal } from 'react-dom'
import { useT } from '../i18n'
import BackButton from './BackButton'
import { AlertCircle, RefreshCw } from 'lucide-react'
import { CLASS_META } from '../utils/classes'

export const Card = ({ className = '', children, as: Tag = 'div', ...p }) => (
  <Tag className={`ui-card rounded-3xl bg-surface shadow-card ring-1 ring-black/[.04] dark:ring-white/[.07] ${className}`} {...p}>{children}</Tag>
)

export const CardHeader = ({ title, subtitle, action, icon: Icon, className = '' }) => {
  const t = useT()
  return (
  <div className={`ui-card-header flex flex-wrap items-center justify-between gap-3 border-b border-line/70 px-5 py-4 ${className}`}>
    <div className="flex min-w-0 items-center gap-3">
      {Icon && (
        <div className="flex h-9 w-9 flex-none items-center justify-center rounded-2xl bg-gradient-to-br from-accent-soft to-transparent text-accent ring-1 ring-inset ring-accent/15">
          <Icon className="h-4 w-4" />
        </div>
      )}
      <div className="min-w-0">
        <h2 className="truncate text-[16px] font-bold tracking-tight text-ink">{t(title)}</h2>
        {subtitle && <p className="mt-0.5 truncate text-xs text-muted">{t(subtitle)}</p>}
      </div>
    </div>
    {action}
  </div>
  )
}

export const Skeleton = ({ className = '' }) => <div aria-hidden="true" className={`animate-pulse rounded-2xl bg-subtle ${className}`} />

export const PageHeader = ({ title, subtitle, eyebrow, children, back = true }) => {
  const t = useT()
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="flex min-w-0 items-start gap-3">
        {back && <BackButton className="mt-1" />}
        <div className="min-w-0">
        <div className="ember-title">
        {eyebrow && <p className="ember-eyebrow mb-1.5 text-xs font-bold uppercase tracking-wider text-accent">{t(eyebrow)}</p>}
        <h1 className="text-[30px] font-extrabold leading-tight tracking-tight text-ink sm:text-[38px]">{t(title)}</h1>
        </div>
        {subtitle && <p className="mt-1.5 max-w-2xl text-sm text-muted">{t(subtitle)}</p>}
        </div>
      </div>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </div>
  )
}

export const ErrorAlert = ({ message, onRetry, title = "Couldn't load this data" }) => (
  <div className="flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-200" role="alert">
    <AlertCircle className="mt-0.5 h-5 w-5 flex-none" />
    <div className="flex-1">
      <p className="font-semibold">{title}</p>
      <p className="mt-0.5 opacity-90">{message}</p>
    </div>
    {onRetry && (
      <button onClick={onRetry} className="inline-flex items-center gap-1.5 rounded-lg bg-surface px-3 py-1.5 font-medium ring-1 ring-red-200 hover:bg-red-100 dark:ring-red-900 dark:hover:bg-red-900/40">
        <RefreshCw className="h-3.5 w-3.5" /> Retry
      </button>
    )}
  </div>
)

export const ClassBadge = ({ cls, size = 'sm' }) => {
  const m = CLASS_META[cls]
  if (!m) return null
  return (
    <span
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full font-semibold ${size === 'lg' ? 'px-3 py-1 text-sm' : 'px-2 py-0.5 text-[11px]'}`}
      style={{ color: m.color, backgroundColor: `${m.color}18`, boxShadow: `inset 0 0 0 1px ${m.color}38` }}
    >
      <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: m.color }} />
      {size === 'lg' ? m.full : cls.toUpperCase()}
    </span>
  )
}

const RISK = {
  high: 'bg-red-50 text-red-700 ring-red-600/20 dark:bg-red-500/10 dark:text-red-300 dark:ring-red-400/30',
  medium: 'bg-amber-50 text-amber-700 ring-amber-600/20 dark:bg-amber-500/10 dark:text-amber-300 dark:ring-amber-400/30',
  low: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20 dark:bg-emerald-500/10 dark:text-emerald-300 dark:ring-emerald-400/30',
}
export const RiskBadge = ({ risk, short }) => (
  <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold capitalize ring-1 ring-inset ${RISK[risk]}`}>
    <span className="h-1.5 w-1.5 rounded-full bg-current" />{risk}{short ? '' : ' risk'}
  </span>
)

export const Badge = ({ tone = 'neutral', children, className = '' }) => {
  const t = {
    neutral: 'bg-subtle text-ink2 ring-line',
    accent: 'bg-accent-soft text-accent ring-accent/20',
    green: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20 dark:bg-emerald-500/10 dark:text-emerald-300 dark:ring-emerald-400/30',
    amber: 'bg-amber-50 text-amber-700 ring-amber-600/20 dark:bg-amber-500/10 dark:text-amber-300 dark:ring-amber-400/30',
    red: 'bg-red-50 text-red-700 ring-red-600/20 dark:bg-red-500/10 dark:text-red-300 dark:ring-red-400/30',
  }
  return <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${t[tone]} ${className}`}>{children}</span>
}

export const Button = ({ variant = 'primary', size = 'md', className = '', children, ...p }) => {
  const styles = {
    primary: 'bg-gradient-to-b from-brand-500 to-brand-700 text-white shadow-button hover:from-brand-600 hover:to-brand-800 disabled:opacity-50',
    dark: 'bg-ink text-surface hover:opacity-90 disabled:opacity-50',
    secondary: 'bg-surface text-ink2 ring-1 ring-inset ring-line hover:bg-subtle disabled:opacity-50',
    ghost: 'text-ink2 hover:bg-subtle disabled:opacity-50',
    danger: 'bg-red-600 text-white hover:bg-red-700 disabled:opacity-50',
  }
  const sizes = { sm: 'px-3 py-1.5 text-xs', md: 'px-4 py-2.5 text-sm', lg: 'px-5 py-3 text-sm' }
  return (
    <button
      className={`inline-flex items-center justify-center gap-2 rounded-full font-semibold transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2 focus-visible:ring-offset-canvas active:scale-[.98] disabled:cursor-not-allowed ${styles[variant]} ${sizes[size]} ${className}`}
      {...p}
    >
      {children}
    </button>
  )
}

export const Segmented = ({ options, value, onChange, size = 'sm' }) => (
  <div className="inline-flex rounded-full bg-subtle p-1 ring-1 ring-inset ring-line" role="group">
    {options.map(([v, l]) => (
      <button key={v} onClick={() => onChange(v)} aria-pressed={value === v}
        className={`rounded-full font-medium transition ${size === 'sm' ? 'px-2.5 py-1 text-xs' : 'px-3.5 py-1.5 text-sm'} ${value === v ? 'bg-surface text-ink shadow-sm' : 'text-muted hover:text-ink'}`}>
        {l}
      </button>
    ))}
  </div>
)

export const Tabs = ({ tabs, value, onChange }) => {
  const t = useT()
  return (
  <div className="ui-tabs flex gap-1 overflow-x-auto border-b border-line" role="tablist">
    {tabs.map(([v, l, Icon]) => (
      <button key={v} onClick={() => onChange(v)} role="tab" aria-selected={value === v}
        className={`-mb-px inline-flex items-center gap-2 whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-medium transition ${value === v ? 'border-brand-600 text-accent' : 'border-transparent text-muted hover:border-line hover:text-ink'}`}>
        {Icon && <Icon className="h-4 w-4" />}{t(l)}
      </button>
    ))}
  </div>
  )
}

export const EmptyState = ({ icon: Icon, title, text, action }) => {
  const t = useT()
  return (
  <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
    {Icon && (
      <div className="ui-empty-icon mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-accent-soft text-accent">
        <Icon className="h-6 w-6" />
      </div>
    )}
    <p className="font-semibold text-ink">{t(title)}</p>
    {text && <p className="mt-1 max-w-sm text-sm text-muted">{t(text)}</p>}
    {action && <div className="mt-4">{action}</div>}
  </div>
  )
}

export const Progress = ({ value, color, className = 'h-1.5' }) => (
  <div className={`overflow-hidden rounded-full bg-subtle ${className}`} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round((value || 0) * 100)}>
    <div className="h-full rounded-full transition-all duration-700" style={{ width: `${Math.max(0, Math.min(1, value || 0)) * 100}%`, background: color || 'rgb(var(--brand-500))' }} />
  </div>
)

export const Modal = ({ open, onClose, title, children, footer, wide }) => {
  if (!open) return null
  // drawn at the top of the page: a glass card (backdrop-filter) would otherwise trap the fixed overlay inside it
  return createPortal(
    <div className="fixed inset-0 z-[80] flex items-end justify-center bg-black/40 p-0 pt-[var(--sat)] sm:items-center sm:p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose?.()}>
      <div role="dialog" aria-modal="true" aria-label={title} className={`max-h-[92vh] w-full overflow-y-auto rounded-t-3xl bg-surface shadow-pop ring-1 ring-line sm:rounded-3xl ${wide ? 'sm:max-w-2xl' : 'sm:max-w-md'}`}>
        <div className="flex items-center justify-between border-b border-line px-5 py-4">
          <h2 className="text-[15px] font-semibold text-ink">{title}</h2>
          <button onClick={onClose} aria-label="Close" className="rounded-full p-1.5 text-muted hover:bg-subtle hover:text-ink">✕</button>
        </div>
        <div className="p-5">{children}</div>
        {footer && <div className="flex flex-wrap justify-end gap-2 border-t border-line px-5 py-3">{footer}</div>}
      </div>
    </div>,
    document.body,
  )
}

export const Switch = ({ checked, onChange, label, disabled }) => (
  <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={() => onChange(!checked)}
    className={`relative inline-flex h-6 w-11 flex-none items-center rounded-full transition disabled:cursor-not-allowed disabled:opacity-50 ${checked ? 'bg-brand-600' : 'bg-line'}`}>
    <span className={`inline-block h-5 w-5 rounded-full bg-white shadow transition ${checked ? 'translate-x-5' : 'translate-x-0.5'}`} />
  </button>
)

/** 10.0: a switch with its label shown next to it (tapping the text toggles too). */
export const Toggle = ({ checked, onChange, label, disabled }) => (
  <span className="inline-flex items-center gap-2.5">
    <Switch checked={checked} onChange={onChange} label={label} disabled={disabled} />
    <button type="button" className="text-left text-[14px] text-ink2" onClick={() => !disabled && onChange(!checked)} tabIndex={-1} aria-hidden="true">{label}</button>
  </span>
)
