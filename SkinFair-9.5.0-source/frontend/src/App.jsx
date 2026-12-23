import KineticIntro, { shouldPlayIntro } from './components/KineticIntro'
import { lazy, Suspense, useEffect, useState } from 'react'
import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { useAuth } from './context/AuthContext'
import Layout from './components/Layout'
import AppLock from './components/AppLock'
import MaintenanceGate from './components/Maintenance'
import { getServer, isNative } from './utils/native'
import Login from './pages/Login'
import Register from './pages/Register'

const VerifyEmail = lazy(() => import('./pages/VerifyEmail'))
const ForgotPassword = lazy(() => import('./pages/ForgotPassword'))
const ResetPassword = lazy(() => import('./pages/ResetPassword'))
const Automations = lazy(() => import('./pages/Automations'))
const AuditLog = lazy(() => import('./pages/AuditLog'))
// route-level code splitting keeps the first load small
// the pages people open most are fetched in the background once the app is idle, so they open instantly
const PREFETCH = [() => import('./pages/Dashboard'), () => import('./pages/Predict'), () => import('./pages/History'), () => import('./pages/Report'), () => import('./pages/Appointments')]
if (typeof window !== 'undefined') {
  const idle = window.requestIdleCallback || ((f) => setTimeout(f, 2500))
  window.addEventListener('load', () => idle(() => PREFETCH.forEach((f) => f().catch(() => {}))), { once: true })
}
const Dashboard = lazy(() => import('./pages/Dashboard'))
const Predict = lazy(() => import('./pages/Predict'))
const ResultsPage = lazy(() => import('./pages/Results'))
const SkinAnalysisPage = lazy(() => import('./pages/SkinAnalysis'))
const Batch = lazy(() => import('./pages/Batch'))
const History = lazy(() => import('./pages/History'))
const Metrics = lazy(() => import('./pages/Metrics'))
const Generator = lazy(() => import('./pages/Generator'))
const ModelCard = lazy(() => import('./pages/ModelCard'))
const Users = lazy(() => import('./pages/Users'))
const Settings = lazy(() => import('./pages/Settings'))
const Report = lazy(() => import('./pages/Report'))
const Referral = lazy(() => import('./pages/Referral'))
const FindCare = lazy(() => import('./pages/FindCare'))
const Timeline = lazy(() => import('./pages/Timeline'))
const Moles = lazy(() => import('./pages/Moles'))
const Diary = lazy(() => import('./pages/Diary'))
const FaceCheck = lazy(() => import('./pages/FaceCheck'))
const Ingredients = lazy(() => import('./pages/Ingredients'))
const Scan3D = lazy(() => import('./pages/Scan3D'))
const AppUpdate = lazy(() => import('./pages/AppUpdate'))
const Plans = lazy(() => import('./pages/Plans'))
const PaymentReturn = lazy(() => import('./pages/Plans').then((m) => ({ default: m.PaymentReturn })))
const TestPay = lazy(() => import('./pages/Plans').then((m) => ({ default: m.TestPay })))
const Checks = lazy(() => import('./pages/Checks'))
const LiveCamera = lazy(() => import('./pages/LiveCamera'))
const AdminConsole = lazy(() => import('./pages/admin/AdminConsole'))
const Reviews = lazy(() => import('./pages/Reviews'))
const Appointments = lazy(() => import('./pages/Appointments'))
const Consult = lazy(() => import('./pages/Consult'))
const Messages = lazy(() => import('./pages/Messages'))
const ProfilePage = lazy(() => import('./pages/ProfilePage'))
const Analytics = lazy(() => import('./pages/Analytics'))
const About = lazy(() => import('./pages/About'))
const Poster = lazy(() => import('./pages/Poster'))
const NotMe = lazy(() => import('./pages/NotMe'))
const SharedReport = lazy(() => import('./pages/SharedReport'))
const Verify = lazy(() => import('./pages/Verify'))
const PhoneCamera = lazy(() => import('./pages/PhoneCamera'))
const RemoteCam = lazy(() => import('./pages/RemoteCam'))
const Connect = lazy(() => import('./pages/Connect'))
const QuickCheck = lazy(() => import('./pages/QuickCheck'))
const Library = lazy(() => import('./pages/Library'))
const ConditionDetail = lazy(() => import('./pages/ConditionDetail'))

// smooth navigation: once the app is idle, load the main pages in the background, one at a time, so opening them
// later is instant (no loading flash). Skipped on slow / data-saver connections.
if (typeof window !== 'undefined') {
  const conn = navigator.connection
  const local = window.Capacitor?.isNativePlatform?.()   // the Android app: pages load from the phone, not the network
  const thrifty = !local && (conn?.saveData || /(^|-)2g$/.test(conn?.effectiveType || ''))
  const idle = window.requestIdleCallback || ((f) => setTimeout(f, 1500))
  const pages = [() => import('./pages/Dashboard'), () => import('./pages/Predict'), () => import('./pages/History'),
    () => import('./pages/Report'), () => import('./pages/FindCare'), () => import('./pages/Appointments'),
    () => import('./pages/Settings'), () => import('./pages/Timeline'), () => import('./pages/LiveCamera'),
    () => import('./pages/Library'), () => import('./components/Body3D'),
    // every page a menu tap can open, so the first open is instant too (inside the Android app the files are on
    // the phone itself, so this costs no data)
    () => import('./pages/Messages'), () => import('./pages/Results'), () => import('./pages/SkinAnalysis'),
    () => import('./pages/ProfilePage'), () => import('./pages/Reviews'), () => import('./pages/QuickCheck'),
    () => import('./pages/ConditionDetail'), () => import('./pages/Analytics'), () => import('./pages/About'),
    () => import('./pages/Batch'), () => import('./pages/Referral'), () => import('./pages/Metrics'),
    () => import('./three/avatar').then((m) => m.loadFigure())]   // the 3D figure is ready before the dashboard asks
  const next = () => { const f = pages.shift(); if (f) f().catch(() => {}).finally(() => idle(next, { timeout: 4000 })) }
  if (!thrifty) window.addEventListener('load', () => setTimeout(() => idle(next, { timeout: 4000 }), 2500), { once: true })
}

const Spinner = () => (
  <div className="flex min-h-screen items-center justify-center bg-frame" role="status" aria-label="Loading">
    <div className="h-10 w-10 animate-spin rounded-full border-4 border-accent-soft border-t-brand-600" />
  </div>
)
const Lazy = ({ children }) => <Suspense fallback={<Spinner />}>{children}</Suspense>

function Protected({ children, admin, feature, staff }) {
  const { user, loading, can } = useAuth()
  const loc = useLocation()
  if (loading) return <Spinner />
  if (!user) return <Navigate to="/login" replace state={{ from: loc }} />
  if (admin && !['admin', 'super_admin'].includes(user.role)) return <Navigate to="/" replace />
  if (feature && !can(feature)) return <Navigate to="/" replace />
  if (staff && user.role === 'patient') return <Navigate to="/" replace />
  return children
}

function PublicOnly({ children }) {
  const { user } = useAuth()
  return user ? <Navigate to="/" replace /> : children
}

export default function App() {
  const loc = useLocation()
  // 9.13.1: the opening animation every time the app opens (phone and web), whether signed in or not
  const [kinetic, setKinetic] = useState(shouldPlayIntro)
  // 9.11: this web layer has drawn its first screen (login, connect or app): tell the updater it works
  useEffect(() => { const t = setTimeout(() => import('./utils/ota').then((m) => m.otaReady()).catch(() => {}), 1500); return () => clearTimeout(t) }, [])
  // Android app: choose the server first (the offline quick check works without one)
  if (isNative && !getServer() && !['/connect', '/quick-check'].includes(loc.pathname)) return <Navigate to="/connect" replace />
  return (
    <>
    {kinetic && <KineticIntro onDone={() => setKinetic(false)} />}
    <AppLock />
    <MaintenanceGate />
    <Routes>
      <Route path="/connect" element={<Lazy><Connect /></Lazy>} />
      <Route path="/about" element={<Lazy><About /></Lazy>} />
      <Route path="/security/not-me" element={<Lazy><NotMe /></Lazy>} />
      <Route path="/poster" element={<Protected><Lazy><Poster /></Lazy></Protected>} />
      <Route path="/quick-check" element={<Lazy><QuickCheck /></Lazy>} />
      <Route path="/login" element={<PublicOnly><Login /></PublicOnly>} />
      <Route path="/register" element={<PublicOnly><Register /></PublicOnly>} />
      <Route path="/verify-email" element={<Lazy><VerifyEmail /></Lazy>} />
      <Route path="/forgot-password" element={<PublicOnly><Lazy><ForgotPassword /></Lazy></PublicOnly>} />
      <Route path="/admin" element={<Protected admin><Lazy><AdminConsole /></Lazy></Protected>} />
      <Route path="/admin/:tab" element={<Protected admin><Lazy><AdminConsole /></Lazy></Protected>} />
      <Route path="/s/:token" element={<Lazy><SharedReport /></Lazy>} />
      <Route path="/verify/:id" element={<Lazy><Verify /></Lazy>} />
      <Route path="/cam/:sid" element={<Protected><Lazy><RemoteCam /></Lazy></Protected>} />
      <Route path="/reset-password" element={<Lazy><ResetPassword /></Lazy>} />
      <Route path="/referral/:id" element={<Protected><Suspense fallback={<Spinner />}><Referral /></Suspense></Protected>} />
      <Route path="/report/:id" element={<Protected><Suspense fallback={<Spinner />}><Report /></Suspense></Protected>} />
      <Route element={<Protected><Layout /></Protected>}>
        <Route index element={<Dashboard />} />
        <Route path="overview" element={<Dashboard full />} />
        <Route path="predict" element={<Predict />} />
        <Route path="results" element={<ResultsPage />} />
        <Route path="skin-analysis/:id" element={<SkinAnalysisPage />} />
        <Route path="batch" element={<Protected feature="batch"><Batch /></Protected>} />
        <Route path="history" element={<History />} />
        <Route path="care" element={<Protected feature="care_finder"><FindCare /></Protected>} />
        <Route path="reviews" element={<Reviews />} />
        <Route path="appointments" element={<Appointments />} />
        <Route path="consult/:id" element={<Consult />} />
        <Route path="messages" element={<Messages />} />
        <Route path="profile" element={<ProfilePage />} />
        <Route path="analytics" element={<Analytics />} />
        <Route path="timeline" element={<Timeline />} />
        <Route path="moles" element={<Moles />} />
        <Route path="diary" element={<Diary />} />
        <Route path="face" element={<Protected feature="face_check"><FaceCheck /></Protected>} />
        <Route path="products" element={<Protected feature="ingredient_check"><Ingredients /></Protected>} />
        <Route path="scan-3d" element={<Protected feature="scan_3d"><Scan3D /></Protected>} />
        <Route path="update" element={<AppUpdate />} />
        <Route path="plans" element={<Plans />} />
        <Route path="payments/return/:id" element={<PaymentReturn />} />
        <Route path="pay/test/:id" element={<TestPay />} />
        <Route path="checks" element={<Checks />} />
        <Route path="phone-camera" element={<Lazy><PhoneCamera /></Lazy>} />
        <Route path="live" element={<Navigate to="/predict?mode=live" replace />} />
        <Route path="library" element={<Library />} />
        <Route path="library/:key" element={<ConditionDetail />} />
        <Route path="metrics" element={<Metrics />} />
        <Route path="generator" element={<Protected feature="generator"><Generator /></Protected>} />
        <Route path="model" element={<ModelCard />} />
        <Route path="users" element={<Protected admin><Users /></Protected>} />
        <Route path="settings" element={<Settings />} />
        <Route path="automations" element={<Protected staff><Automations /></Protected>} />
        <Route path="audit" element={<Protected admin><AuditLog /></Protected>} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
    </>
  )
}
