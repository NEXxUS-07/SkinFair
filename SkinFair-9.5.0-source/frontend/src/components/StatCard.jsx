import { ArrowDownRight, ArrowUpRight } from 'lucide-react'
import { Card, Skeleton } from './ui'
import CountUp from './CountUp'

const TONES = {
  brand: 'bg-accent-soft text-accent',
  green: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-400',
  amber: 'bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-400',
  red: 'bg-red-50 text-red-600 dark:bg-red-500/10 dark:text-red-400',
  violet: 'bg-violet-50 text-violet-600 dark:bg-violet-500/10 dark:text-violet-400',
}

export default function StatCard({ icon: Icon, label, value, sub, trend, badge, tone = 'brand', loading, children }) {
  return (
    <Card className="group relative overflow-hidden p-5 transition-all hover:-translate-y-0.5 hover:shadow-pop">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[13px] font-medium text-muted">{label}</p>
          {loading ? <Skeleton className="mt-2 h-8 w-24" /> : (
            <div className="mt-1.5 flex items-baseline gap-2">
              <p className="text-[28px] font-bold leading-none tracking-tight text-ink tabular-nums"><CountUp value={value} /></p>
              {trend != null && (
                <span className={`inline-flex items-center text-xs font-semibold ${trend >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}`}>
                  {trend >= 0 ? <ArrowUpRight className="h-3.5 w-3.5" /> : <ArrowDownRight className="h-3.5 w-3.5" />}{Math.abs(trend).toFixed(0)}%
                </span>
              )}
            </div>
          )}
        </div>
        <div className={`flex h-10 w-10 flex-none items-center justify-center rounded-xl ${TONES[tone]}`}><Icon className="h-5 w-5" /></div>
      </div>
      <div className="mt-3 flex min-h-[20px] items-center justify-between gap-2">
        {sub && <p className="truncate text-xs text-muted">{sub}</p>}
        {badge}
      </div>
      {children}
    </Card>
  )
}
