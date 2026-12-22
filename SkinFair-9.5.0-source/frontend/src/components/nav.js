import { BookHeart, Video, Bandage, Gauge, ClipboardList, UserRound, MessagesSquare, LineChart, CalendarCheck, Smartphone, BarChart3, ShieldHalf, Stethoscope, ScrollText, BookOpen, Boxes, Camera, FileBadge2, GitCompareArrows, History, LayoutDashboard, MapPinned, ScanSearch, Settings, Sparkles, Users, Workflow } from 'lucide-react'

export const NAV_GROUPS = [
  {
    label: 'Clinical',
    items: [
      { to: '/', label: 'Dashboard', icon: LayoutDashboard, end: true },
      { to: '/overview', label: 'Full dashboard', icon: Gauge, notFor: ['patient'], feature: 'full_dashboard' },
      { to: '/predict', label: 'New Analysis', icon: ScanSearch },
      { to: '/results', label: 'Results', icon: ClipboardList },
      { to: '/phone-camera', label: 'Phone Camera', icon: Smartphone, desktopOnly: true, feature: 'phone_camera' },
      { to: '/batch', label: 'Batch Analysis', icon: Boxes, feature: 'batch' },
      { to: '/history', label: 'Patients', icon: History },
      { to: '/timeline', label: 'Lesion Tracking', icon: GitCompareArrows, feature: 'lesion_tracking' },
      { to: '/checks', label: 'Scalp & Wounds', icon: Bandage, anyFeature: ['scalp_check', 'wound_check'] },
      { to: '/diary', label: 'Skin diary', icon: BookHeart },
      { to: '/appointments', label: 'Appointments', icon: CalendarCheck, feature: 'appointments' },
      { to: '/appointments?call=1', label: 'Video call', icon: Video, feature: 'appointments' },
      { to: '/messages', label: 'Messages', icon: MessagesSquare, badge: 'messages', feature: 'messages' },
      { to: '/reviews', label: 'Doctor Review', icon: Stethoscope, roles: ['clinician', 'admin', 'super_admin'] },
      { to: '/care', label: 'Find Care', icon: MapPinned, feature: 'care_finder' },
      { to: '/library', label: 'Conditions & Medicines', icon: BookOpen, feature: 'library' },
    ],
  },
  {
    label: 'Research',
    items: [
      { to: '/metrics', label: 'Fairness Metrics', icon: BarChart3 , notFor: ['patient'] },
      { to: '/generator', label: 'Synthetic Generator', icon: Sparkles, feature: 'generator' , notFor: ['patient'] },
      { to: '/model', label: 'Model Card', icon: FileBadge2 , notFor: ['patient'] },
    ],
  },
  {
    label: 'Workspace',
    items: [
      { to: '/analytics', label: 'Analytics', icon: LineChart, roles: ['clinician', 'admin', 'super_admin'], feature: 'analytics' },
      { to: '/automations', label: 'Automations', icon: Workflow , notFor: ['patient'] },
      { to: '/users', label: 'Users', icon: Users, admin: true },
      { to: '/audit', label: 'Audit Log', icon: ScrollText, admin: true },
      { to: '/admin', label: 'Admin Panel', icon: ShieldHalf, admin: true },
      { to: '/profile', label: 'My profile', icon: UserRound },
      { to: '/settings', label: 'Settings', icon: Settings },
    ],
  },
]

export const ALL_NAV = NAV_GROUPS.flatMap((g) => g.items.map((i) => ({ ...i, group: g.label })))

/** Nav items this user may see: admin-only pages for admins, and features not switched off for the role. */
const TOUCH = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches
export const visibleNav = (items, user, can) => items.filter((i) => !(i.desktopOnly && TOUCH) && !(i.notFor || []).includes(user?.role) && (!i.admin || ['admin', 'super_admin'].includes(user?.role)) && (!i.feature || can(i.feature)) && (!i.anyFeature || i.anyFeature.some((f) => can(f))) && (!i.roles || i.roles.includes(user?.role)))
