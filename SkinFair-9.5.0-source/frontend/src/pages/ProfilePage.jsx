import { Link } from 'react-router-dom'
import { Bell, ChevronRight, Palette, ShieldCheck, Smartphone } from 'lucide-react'
import { Card, PageHeader } from '../components/ui'
import { useAuth } from '../context/AuthContext'
import { isNative } from '../utils/native'
import { AccountType, MyData, Profile } from './Settings'

/** My profile: who I am (picture, name, account type) and my data. Settings is a separate page. */
export default function ProfilePage() {
  const { user } = useAuth()
  const links = [['/settings?tab=security', 'Security & devices', 'Password, two-step sign-in, signed-in devices', ShieldCheck],
    ['/settings?tab=notifications', 'Notifications & sounds', 'E-mails, alert tones, live notifications', Bell],
    ['/settings?tab=appearance', 'Appearance', 'Light or dark, colour, style, language', Palette],
    ...(isNative ? [['/settings?tab=phone', 'This phone', 'Clinic connection, fingerprint unlock', Smartphone]] : [])]
  return (
    <div className="mx-auto max-w-5xl animate-fadein space-y-6">
      <PageHeader eyebrow="Account" title="My profile" subtitle={`Signed in as ${user?.email}`} />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <div className="space-y-6">
          <Profile />
          <AccountType />
        </div>
        <div className="space-y-6">
          <Card className="overflow-hidden">
            <p className="px-5 pb-2 pt-4 text-xs font-bold uppercase tracking-wider text-muted">Settings</p>
            <ul className="divide-y divide-line/70">
              {links.map(([to, title, text, Icon]) => (
                <li key={to}>
                  <Link to={to} className="flex items-center gap-3 px-5 py-3.5 transition hover:bg-subtle">
                    <span className="flex h-10 w-10 flex-none items-center justify-center rounded-2xl bg-accent-soft text-accent"><Icon className="h-5 w-5" /></span>
                    <span className="min-w-0 flex-1"><span className="block text-sm font-semibold text-ink">{title}</span><span className="block truncate text-xs text-muted">{text}</span></span>
                    <ChevronRight className="h-4 w-4 text-muted" />
                  </Link>
                </li>
              ))}
            </ul>
          </Card>
          <MyData />
        </div>
      </div>
    </div>
  )
}
