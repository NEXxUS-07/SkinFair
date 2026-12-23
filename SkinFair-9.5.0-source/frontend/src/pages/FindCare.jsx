import { locationTap } from '../utils/nativeGeo'
import { useEffect, useMemo, useRef, useState } from 'react'
import { isDesktop } from '../utils/desktop'
import { createPortal } from 'react-dom'
import { useSearchParams } from 'react-router-dom'
import { lazy, Suspense } from 'react'
import {
  Accessibility, AlertTriangle, Ambulance, BedDouble, Building2, Car, Check, Clock, Copy, ExternalLink, Flag, Footprints, Globe,
  Loader2, LocateFixed, Mail, MapPinned, MessageCircle, Navigation, Phone, Pill, Radio, Search, Share2, ShieldPlus, Siren,
  Smartphone, Stethoscope, X,
} from 'lucide-react'
import { Badge, Button, Card, CardHeader, EmptyState, ErrorAlert, PageHeader, Segmented, Skeleton } from '../components/ui'
import { useToast } from '../context/ToastContext'
import { careApi, errorMessage } from '../utils/api'
import { useLiveEvent } from '../utils/live'
import WeatherCard from '../components/WeatherCard'
import { better, lastKnown, preciseFix, remember } from '../utils/location'
import { openStatus, weeklyTable } from '../utils/openingHours'

const CAT = {
  dermatology: { label: 'Dermatology', color: '#7C3AED', icon: Stethoscope },
  hospital: { label: 'Hospital', color: '#DC2626', icon: Building2 },
  clinic: { label: 'Clinic', color: '#157F46', icon: Stethoscope },
  doctor: { label: 'Doctor', color: '#0D9488', icon: Stethoscope },
  pharmacy: { label: 'Pharmacy', color: '#16A34A', icon: Pill },
}
const FILTERS = [['all', 'All'], ['dermatology', 'Dermatology'], ['hospital', 'Hospitals'], ['clinic', 'Clinics & doctors'], ['pharmacy', 'Pharmacies']]

const kmBetween = (a, b) => {
  const p = Math.PI / 180
  const h = 0.5 - Math.cos((b[0] - a[0]) * p) / 2 + Math.cos(a[0] * p) * Math.cos(b[0] * p) * (1 - Math.cos((b[1] - a[1]) * p)) / 2
  return 12742 * Math.asin(Math.sqrt(h))
}
// road distance ≈ 1.3 × straight line; average urban speeds
const eta = (km) => {
  const road = km * 1.3
  const f = (min) => (min < 60 ? `${Math.max(1, Math.round(min))} min` : `${Math.floor(min / 60)} h ${Math.round(min % 60)} min`)
  return { walk: f((road / 4.8) * 60), drive: f((road / 22) * 60 + 2), road }
}
const tel = (p) => `tel:${p.replace(/[^\d+]/g, '')}`
const waNumber = (p) => p.replace(/[^\d]/g, '')
const fmtKm = (km) => (km < 1 ? `${Math.round(km * 1000)} m` : `${km.toFixed(1)} km`)

const Map3D = lazy(() => import('../components/Map3D'))
const mapFallback = <div className="h-full w-full animate-pulse bg-subtle" />

function OpenBadge({ hours }) {
  const s = openStatus(hours)
  if (s.state === 'unknown') return hours ? <span className="truncate text-[11px] text-muted">{s.label}</span> : null
  return <Badge tone={s.state === 'open' ? (s.closingSoon ? 'amber' : 'green') : 'red'}><Clock className="h-3 w-3" />{s.label}</Badge>
}

function PlaceDetail({ p, here, onClose }) {
  const toast = useToast()
  const [copied, setCopied] = useState(false)
  const c = CAT[p.category]
  const Icon = c.icon
  const e = eta(p.distance_km)
  const table = weeklyTable(p.opening_hours)
  const mapsUrl = `https://www.google.com/maps/search/?api=1&query=${p.lat},${p.lon}`
  const shareText = `${p.name}${p.address ? `, ${p.address}` : ''}${p.phone ? ` · Tel ${p.phones[0]}` : ''}\n${mapsUrl}`
  const copy = async () => {
    try { await navigator.clipboard.writeText(shareText); setCopied(true); setTimeout(() => setCopied(false), 1500) } catch { toast.error('Copy failed') }
  }
  useEffect(() => {
    const h = (ev) => ev.key === 'Escape' && onClose()
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [onClose])
  const facts = [
    p.emergency && [Siren, 'Emergency department', 'Yes — accepts emergencies'],
    p.specialities.length > 0 && [Stethoscope, 'Specialities', p.specialities.join(', ')],
    p.operator && [Building2, 'Operator', `${p.operator}${p.operator_type ? ` (${p.operator_type})` : ''}`],
    p.beds && [BedDouble, 'Beds', p.beds],
    p.wheelchair && [Accessibility, 'Wheelchair access', { yes: 'Accessible', limited: 'Limited access', no: 'Not accessible' }[p.wheelchair] || p.wheelchair],
    p.fee && [ShieldPlus, 'Fee', p.fee === 'no' ? 'Free' : p.fee === 'yes' ? 'Paid' : p.fee],
  ].filter(Boolean)

  return createPortal(
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/40 backdrop-blur-[2px]" onClick={onClose}>
      <aside className="pt-[var(--sat)] pb-[var(--sab)] flex h-full w-full max-w-lg animate-slidein flex-col border-l border-line bg-surface shadow-pop" onClick={(ev) => ev.stopPropagation()}>
        <div className="flex items-start gap-3 border-b border-line px-6 py-4">
          <div className="flex h-11 w-11 flex-none items-center justify-center rounded-xl" style={{ background: `${c.color}18`, color: c.color }}><Icon className="h-5 w-5" /></div>
          <div className="min-w-0 flex-1">
            <h2 className="text-lg font-bold leading-snug text-ink">{p.name}</h2>
            <div className="mt-1 flex flex-wrap items-center gap-1.5"><Badge tone={p.category === 'dermatology' ? 'accent' : 'neutral'}>{c.label}</Badge>{p.emergency && <Badge tone="red"><Siren className="h-3 w-3" /> Emergency</Badge>}<OpenBadge hours={p.opening_hours} /></div>
          </div>
          <button onClick={onClose} className="rounded-lg p-1.5 text-muted hover:bg-subtle hover:text-ink" aria-label="Close"><X className="h-5 w-5" /></button>
        </div>
        <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
          <div className="h-48 overflow-hidden rounded-xl ring-1 ring-line">
            <Suspense fallback={mapFallback}>
              <Map3D you={here} focus={{ center: [p.lat, p.lon], zoom: 16 }} markers={[{ id: 'p', lat: p.lat, lon: p.lon, color: c.color, size: 18, title: p.name }]} />
            </Suspense>
          </div>
          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="rounded-xl bg-subtle p-3"><MapPinned className="mx-auto h-4 w-4 text-accent" /><p className="mt-1 text-sm font-bold text-ink">{fmtKm(p.distance_km)}</p><p className="text-[11px] text-muted">straight line</p></div>
            <div className="rounded-xl bg-subtle p-3"><Car className="mx-auto h-4 w-4 text-accent" /><p className="mt-1 text-sm font-bold text-ink">~{e.drive}</p><p className="text-[11px] text-muted">by car</p></div>
            <div className="rounded-xl bg-subtle p-3"><Footprints className="mx-auto h-4 w-4 text-accent" /><p className="mt-1 text-sm font-bold text-ink">~{e.walk}</p><p className="text-[11px] text-muted">walking</p></div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <a href={p.directions_url} target="_blank" rel="noreferrer" className="inline-flex items-center justify-center gap-2 rounded-lg bg-brand-600 px-3 py-2.5 text-sm font-semibold text-white hover:bg-brand-700"><Navigation className="h-4 w-4" /> Directions</a>
            {p.phones[0] ? <a href={tel(p.phones[0])} className="inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-600 px-3 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700"><Phone className="h-4 w-4" /> Call now</a>
              : <a href={`https://www.google.com/search?q=${encodeURIComponent(`${p.name} ${p.city || ''} phone`)}`} target="_blank" rel="noreferrer" className="inline-flex items-center justify-center gap-2 rounded-lg bg-surface px-3 py-2.5 text-sm font-medium text-ink2 ring-1 ring-line hover:bg-subtle"><Search className="h-4 w-4" /> Find phone</a>}
          </div>

          <section>
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">Contact</p>
            <div className="divide-y divide-line rounded-xl border border-line text-sm">
              <div className="flex gap-3 p-3"><MapPinned className="mt-0.5 h-4 w-4 flex-none text-muted" /><div className="min-w-0 flex-1"><p className="text-ink">{p.address || 'Street address not listed'}</p><p className="text-xs text-muted">{p.lat.toFixed(5)}, {p.lon.toFixed(5)}</p></div></div>
              {p.phones.map((ph) => <a key={ph} href={tel(ph)} className="flex items-center gap-3 p-3 hover:bg-subtle"><Phone className="h-4 w-4 text-muted" /><span className="flex-1 text-ink">{ph}</span><span className="text-xs text-accent">Call</span></a>)}
              {(p.whatsapp || p.phones[0]) && <a href={`https://wa.me/${waNumber(p.whatsapp || p.phones[0])}`} target="_blank" rel="noreferrer" className="flex items-center gap-3 p-3 hover:bg-subtle"><MessageCircle className="h-4 w-4 text-emerald-700" /><span className="flex-1 text-ink">WhatsApp {p.whatsapp ? '' : '(if available)'}</span><ExternalLink className="h-3.5 w-3.5 text-muted" /></a>}
              {p.email && <a href={`mailto:${p.email}`} className="flex items-center gap-3 p-3 hover:bg-subtle"><Mail className="h-4 w-4 text-muted" /><span className="flex-1 truncate text-ink">{p.email}</span></a>}
              {p.website && <a href={p.website.startsWith('http') ? p.website : `https://${p.website}`} target="_blank" rel="noreferrer" className="flex items-center gap-3 p-3 hover:bg-subtle"><Globe className="h-4 w-4 text-muted" /><span className="flex-1 truncate text-accent">{p.website.replace(/^https?:\/\//, '')}</span><ExternalLink className="h-3.5 w-3.5 text-muted" /></a>}
            </div>
          </section>

          <section>
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">Opening hours</p>
            {table ? (
              <div className="rounded-xl border border-line p-1">
                {table.map((r) => (
                  <div key={r.day} className={`flex justify-between rounded-lg px-3 py-1.5 text-sm ${r.today ? 'bg-accent-soft font-semibold text-accent' : 'text-ink2'}`}>
                    <span>{r.day}{r.today && ' (today)'}</span><span className={r.text === 'Closed' && !r.today ? 'text-muted' : ''}>{r.text}</span>
                  </div>
                ))}
              </div>
            ) : <p className="rounded-xl border border-line p-3 text-sm text-ink2">{p.opening_hours || 'Not listed. Call ahead to confirm.'}</p>}
          </section>

          {facts.length > 0 && (
            <section>
              <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">Facility details</p>
              <div className="divide-y divide-line rounded-xl border border-line text-sm">
                {facts.map(([FIcon, k, v]) => <div key={k} className="flex gap-3 p-3"><FIcon className="mt-0.5 h-4 w-4 flex-none text-muted" /><div><p className="text-xs text-muted">{k}</p><p className="capitalize text-ink">{v}</p></div></div>)}
              </div>
            </section>
          )}
          {p.description && <p className="rounded-xl bg-subtle p-3 text-sm text-ink2">{p.description}</p>}

          <div className="flex flex-wrap gap-2">
            <a href={`https://wa.me/?text=${encodeURIComponent(shareText)}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded-lg bg-surface px-3 py-1.5 text-xs font-medium text-ink2 ring-1 ring-line hover:bg-subtle"><Share2 className="h-3.5 w-3.5" /> Share location</a>
            <button onClick={copy} className="inline-flex items-center gap-1.5 rounded-lg bg-surface px-3 py-1.5 text-xs font-medium text-ink2 ring-1 ring-line hover:bg-subtle">{copied ? <Check className="h-3.5 w-3.5 text-emerald-700" /> : <Copy className="h-3.5 w-3.5" />} {copied ? 'Copied' : 'Copy details'}</button>
            <a href={mapsUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded-lg bg-surface px-3 py-1.5 text-xs font-medium text-ink2 ring-1 ring-line hover:bg-subtle"><ExternalLink className="h-3.5 w-3.5" /> Google Maps</a>
            <a href={p.osm_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded-lg bg-surface px-3 py-1.5 text-xs font-medium text-ink2 ring-1 ring-line hover:bg-subtle"><ExternalLink className="h-3.5 w-3.5" /> OpenStreetMap</a>
          </div>
          <p className="text-[11px] text-muted">{p.check_date ? `Last verified on OpenStreetMap: ${p.check_date}. ` : ''}Community map data can be out of date. Please call ahead. <a href={p.osm_note_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-accent hover:underline"><Flag className="h-3 w-3" />Report wrong info</a></p>
        </div>
      </aside>
    </div>,
    document.body,
  )
}

/** "Set my location on the map": the next click on the map becomes the search location. */

export default function FindCare() {
  const [params] = useSearchParams()
  const reason = params.get('reason')
  const [loc, setLoc] = useState(null)
  const [label, setLabel] = useState('')
  const [picking, setPicking] = useState(false)
  const [area, setArea] = useState(null)
  const [q, setQ] = useState('')
  const [radius, setRadius] = useState(5)
  const [filter, setFilter] = useState(params.get('specialty') === 'dermatology' ? 'dermatology' : 'all')
  const [flags, setFlags] = useState({ open: false, emergency: false, phone: false, wheelchair: false })
  const [sort, setSort] = useState('distance')
  const [data, setData] = useState(null)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [sel, setSel] = useState(null)
  const [detail, setDetail] = useState(null)
  const [live, setLive] = useState(false)
  const [accuracy, setAccuracy] = useState(null)
  const [updated, setUpdated] = useState(null)
  const watchId = useRef(null)
  const lastSearch = useRef(null)
  const fix = useRef(null)   // the fix on screen {lat, lon, accuracy, at}: a rougher one never replaces it
  const toast = useToast()

  const search = async (lat, lon, r = radius) => {
    setBusy('places')
    setError('')
    careApi.reverse(lat, lon).then(setArea).catch(() => {})
    try {
      setData(await careApi.nearby(lat, lon, r))
    } catch (e) { setError(errorMessage(e)) } finally { setBusy('') }
  }

  const gotPosition = (p, quiet) => {
    const l = [p.coords.latitude, p.coords.longitude]
    const next = { lat: l[0], lon: l[1], accuracy: Math.round(p.coords.accuracy) }
    if (fix.current && !better(next, fix.current, fix.current.at)) { if (!quiet) setBusy(''); return }
    fix.current = { ...next, at: Date.now() }
    remember({ lat: l[0], lon: l[1], accuracy: Math.round(p.coords.accuracy), source: 'gps' })
    setLoc(l)
    setAccuracy(Math.round(p.coords.accuracy))
    setLabel('live')
    setUpdated(new Date())
    if (!lastSearch.current || kmBetween(lastSearch.current, l) > 1) {
      lastSearch.current = l
      search(...l)
    } else if (!quiet) setBusy('')
  }

  // approximate (city-level) location from the internet connection: used when GPS / Wi-Fi location is not
  // available (always in the desktop app, or when the browser blocks it)
  const approximate = async (quiet = false) => {
    setBusy('locate')
    try {
      const r = await careApi.locate()
      const l = [r.lat, r.lon]
      remember({ lat: r.lat, lon: r.lon, accuracy: r.accuracy_km * 1000, source: 'ip', city: [r.city, r.country].filter(Boolean).join(', ') })
      setLoc(l)
      setAccuracy(r.accuracy_km * 1000)
      setLabel(`approximate: ${[r.city, r.country].filter(Boolean).join(', ')}`)
      setUpdated(new Date())
      lastSearch.current = l
      await search(...l)
      if (!quiet) toast.info('Approximate location', 'Found from your internet connection (about 10 km). Search your area for exact results.')
    } catch (err) { setBusy(''); if (!quiet) toast.error('Location unavailable', errorMessage(err)) }
  }

  // fast: a rough fix (Wi-Fi / cell / a recent fix) usually arrives within a second and the search starts at once;
  // precise GPS follows and only searches again if it moved the point by more than 1 km
  const locate = (quiet = false) => {
    if (!navigator.geolocation || isDesktop) { approximate(quiet); return }
    setBusy('locate')
    let got = false
    let failed = 0
    // a phone never falls back to the internet-address location: that is found by the server, i.e. it is the
    // computer's place, not the phone's. Tell the user to switch location on instead (or search / pick on the map).
    const fail = () => {
      failed += 1
      if (failed !== 2 || got) return
      setBusy('')
      toast.error('Location is off', 'Turn on location (GPS) and allow SkinFair to use it, or search for your area.')
    }
    navigator.geolocation.getCurrentPosition(
      (p) => { if (!got) { got = true; lastSearch.current = null; gotPosition(p) } },
      fail, { enableHighAccuracy: false, timeout: 4000, maximumAge: 300000 })
    // precise GPS keeps tightening (the first satellite fix is often 50-500 m off) until about 20 m
    preciseFix((l) => {
      if (!got) lastSearch.current = null
      got = true
      gotPosition({ coords: { latitude: l.lat, longitude: l.lon, accuracy: l.accuracy } }, true)
    }).then((b) => { if (!b) fail() })
  }

  // desktop: borrow the live GPS of my phone (signed in to the same account)
  const [phoneWait, setPhoneWait] = useState(false)
  const fromPhone = (r) => {
    const l = [r.lat, r.lon]
    setLoc(l); setAccuracy(r.accuracy || null); setLabel('from your phone (live GPS)'); setUpdated(new Date()); setPhoneWait(false)
    if (!lastSearch.current || kmBetween(lastSearch.current, l) > 1) { lastSearch.current = l; search(...l) }
  }
  useLiveEvent(['location.update'], (ev) => { if (isDesktop || phoneWait) fromPhone(ev) })
  const askPhone = async () => {
    try {
      setPhoneWait(true)
      const r = await careApi.askPhoneLocation()
      toast.info('Asked your phone', r.screens > 1 ? 'Tap “Share” on your phone (SkinFair must be open there).' : 'Open SkinFair on your phone, signed in to this account, then tap “Share”.')
      setTimeout(() => setPhoneWait(false), 120000)
    } catch (err) { setPhoneWait(false); toast.error('Could not reach your phone', errorMessage(err)) }
  }
  // the last known place shows at once (results from the cache are instant) while a fresh fix is found
  useEffect(() => {
    const c = lastKnown()
    if (!c) return
    const l = [c.lat, c.lon]
    setLoc(l); setAccuracy(c.accuracy || null); setLabel('last known: updating…'); lastSearch.current = l; search(...l)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (isDesktop) { careApi.phoneLocation().then((r) => (r.age_s < 600 ? fromPhone(r) : locate(true))).catch(() => locate(true)) } else locate(true) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!live) return undefined
    if (!navigator.geolocation || isDesktop) {
      // no GPS here: refresh the approximate location every 2 minutes
      approximate(true)
      const t = setInterval(() => approximate(true), 120000)
      return () => clearInterval(t)
    }
    watchId.current = navigator.geolocation.watchPosition((p) => gotPosition(p, true),
      () => { setLive(false); toast.info('Live location stopped', 'Turn on location (GPS) and allow SkinFair to use it.') },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 30000 })
    return () => navigator.geolocation.clearWatch(watchId.current)
  }, [live]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (loc) search(loc[0], loc[1], radius) }, [radius]) // eslint-disable-line react-hooks/exhaustive-deps

  const geocode = async (e) => {
    e.preventDefault()
    if (q.trim().length < 2) return
    setBusy('geo')
    setError('')
    setLive(false)
    try {
      const r = await careApi.geocode(q.trim())
      if (!r.length) { setBusy(''); return toast.info('No match', 'Try a city, area or postcode') }
      const l = [r[0].lat, r[0].lon]
      setLoc(l)
      setAccuracy(null)
      setLabel(r[0].name)
      lastSearch.current = l
      await search(...l)
    } catch (err) { setError(errorMessage(err)); setBusy('') }
  }

  // live distances: recomputed from the current position on every location update (no re-fetch)
  const enriched = useMemo(() => (data?.places || []).map((p) => {
    const d = loc ? kmBetween(loc, [p.lat, p.lon]) : p.distance_km
    return { ...p, distance_km: Math.round(d * 100) / 100, status: openStatus(p.opening_hours) }
  }), [data, loc])

  const places = useMemo(() => enriched
    .filter((p) => filter === 'all' || p.category === filter || (filter === 'clinic' && p.category === 'doctor'))
    .filter((p) => !flags.open || p.status.state === 'open')
    .filter((p) => !flags.emergency || p.emergency || p.status.label === 'Open 24 hours')
    .filter((p) => !flags.phone || p.phones.length)
    .filter((p) => !flags.wheelchair || p.wheelchair === 'yes' || p.wheelchair === 'limited')
    .sort((a, b) => (sort === 'name' ? a.name.localeCompare(b.name) : a.distance_km - b.distance_km)), [enriched, filter, flags, sort])

  const nearestEmergency = useMemo(() => [...enriched].filter((p) => p.category === 'hospital')
    .sort((a, b) => (b.emergency - a.emergency) || a.distance_km - b.distance_km)[0], [enriched])
  const gmaps = (term) => `https://www.google.com/maps/search/${encodeURIComponent(term)}${loc ? `/@${loc[0]},${loc[1]},13z` : ''}`
  const em = area?.emergency || { ambulance: '112', general: '112' }
  const toggleFlag = (k) => setFlags((f) => ({ ...f, [k]: !f[k] }))

  return (
    <div className="animate-fadein space-y-6">
      <PageHeader eyebrow="Clinical" title="Find care nearby" subtitle="Live map of dermatologists, skin clinics, hospitals and pharmacies around you, with opening hours, contact details, travel times and directions.">
        <a href={gmaps('dermatologist')} target="_blank" rel="noreferrer"><Button variant="secondary"><ExternalLink className="h-4 w-4" /> Google Maps</Button></a>
      </PageHeader>

      {reason && (
        <div className="flex gap-3 rounded-xl bg-amber-50 p-4 text-sm text-amber-900 ring-1 ring-amber-200 dark:bg-amber-500/10 dark:text-amber-200 dark:ring-amber-500/20">
          <Stethoscope className="mt-0.5 h-5 w-5 flex-none" />
          <p><b>Recommended:</b> {reason}. Look for a <b>dermatologist</b> or skin clinic below, or ask your family doctor for a referral.</p>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
        <div className="flex flex-wrap items-center gap-3 rounded-2xl bg-red-600 p-4 text-white shadow-sm">
          <Ambulance className="h-8 w-8 flex-none" />
          <div className="min-w-0 flex-1 text-sm"><p className="font-bold">Emergency{area?.country_code ? ` (${area.country_code.toUpperCase()})` : ''}</p><p className="text-white/95">Severe bleeding, rapidly spreading redness with fever, facial swelling or trouble breathing</p></div>
          <div className="flex gap-2">
            <a href={tel(em.ambulance)} className="rounded-lg bg-white px-3 py-2 text-sm font-bold text-red-700 hover:bg-red-50">Call {em.ambulance}</a>
            {em.general !== em.ambulance && <a href={tel(em.general.split(' ')[0])} className="rounded-lg bg-red-700 px-3 py-2 text-sm font-bold text-white ring-1 ring-white/40 hover:bg-red-800">{em.general}</a>}
          </div>
        </div>
        {nearestEmergency ? (
          <button onClick={() => setDetail(nearestEmergency)} className="flex items-center gap-4 rounded-2xl border border-line bg-surface p-4 text-left shadow-card transition hover:border-red-300">
            <div className="flex h-11 w-11 flex-none items-center justify-center rounded-xl bg-red-50 text-red-600 dark:bg-red-500/10"><Siren className="h-5 w-5" /></div>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold uppercase tracking-wide text-red-600">Nearest {nearestEmergency.emergency ? 'emergency ' : ''}hospital</p>
              <p className="truncate font-semibold text-ink">{nearestEmergency.name}</p>
              <p className="text-xs text-muted">{fmtKm(nearestEmergency.distance_km)} · ~{eta(nearestEmergency.distance_km).drive} by car{nearestEmergency.phones[0] ? ` · ${nearestEmergency.phones[0]}` : ''}</p>
            </div>
            <span className="rounded-lg bg-red-600 px-3 py-2 text-xs font-semibold text-white">Details</span>
          </button>
        ) : <div className="flex items-center rounded-2xl border border-dashed border-line p-4 text-sm text-muted">{busy ? 'Finding the nearest hospital…' : 'Share your location to see the nearest hospital.'}</div>}
      </div>

      {loc && <WeatherCard at={loc} />}
      <Card className="p-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
          <Button onClick={() => { locationTap(); locate() }} disabled={!!busy}>{busy === 'locate' ? <Loader2 className="h-4 w-4 animate-spin" /> : <LocateFixed className="h-4 w-4" />} {isDesktop ? 'Approximate location' : 'Use my live location'}</Button>
          {isDesktop && <Button variant="secondary" onClick={askPhone} disabled={phoneWait}>{phoneWait ? <Loader2 className="h-4 w-4 animate-spin" /> : <Smartphone className="h-4 w-4" />} {phoneWait ? 'Waiting for your phone…' : "Use my phone's GPS"}</Button>}
          <button onClick={() => setLive((v) => !v)} className={`inline-flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm font-medium ring-1 ring-inset transition ${live ? 'bg-emerald-50 text-emerald-700 ring-emerald-300 dark:bg-emerald-500/10 dark:text-emerald-300' : 'bg-surface text-ink2 ring-line hover:bg-subtle'}`}>
            <Radio className={`h-4 w-4 ${live ? 'animate-pulse' : ''}`} /> Live tracking {live ? 'on' : 'off'}
          </button>
          <button onClick={() => { setLive(false); if (!loc) { setLoc([20.59, 78.96]); setLabel('pick') } setPicking((v) => !v) }}
            className={`inline-flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm font-medium ring-1 ring-inset transition ${picking ? 'bg-accent-soft text-accent ring-brand-500' : 'bg-surface text-ink2 ring-line hover:bg-subtle'}`}>
            <MapPinned className="h-4 w-4" /> {picking ? 'Click the map…' : 'Set on map'}
          </button>
          <form onSubmit={geocode} className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="…or search a city, area or postcode and press Enter" className="input pl-9" />
          </form>
          <select value={radius} onChange={(e) => setRadius(+e.target.value)} className="input lg:w-36" aria-label="Search radius">
            {[2, 5, 10, 20].map((r) => <option key={r} value={r}>Within {r} km</option>)}
          </select>
        </div>
        {loc && (
          <p className="mt-3 flex flex-wrap items-center gap-1.5 text-xs text-muted">
            <MapPinned className="h-3.5 w-3.5" />
            <span className="font-medium text-ink2">{label === 'live' ? (area?.area || 'Your live location') : label === 'pick' ? 'Pick a place on the map' : label}</span>
            {label === 'live' && accuracy != null && <span>· accuracy ±{accuracy} m</span>}
            {live && updated && <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400"><span className="h-1.5 w-1.5 animate-pulse rounded-full bg-current" /> live · updated {updated.toLocaleTimeString()}</span>}
          </p>
        )}
      </Card>

      {error && <ErrorAlert title="Couldn't load nearby places" message={`${error}. You can still use the Google Maps link above.`} onRetry={() => loc && search(...loc)} />}

      {!loc && !busy ? (
        <Card><EmptyState icon={MapPinned} title="Where should we look?" text="Allow location access (your browser will ask) or search for your city to see nearby care on a live map."
          action={<Button onClick={() => { locationTap(); locate() }}><LocateFixed className="h-4 w-4" /> Use my live location</Button>} /></Card>
      ) : (
        <div className="grid gap-6 xl:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)]">
          <Card className="overflow-hidden xl:sticky xl:top-2 xl:self-start">
            <div className={`relative z-0 h-[420px] xl:h-[660px] ${picking ? 'cursor-crosshair' : ''}`}>
              {picking && <div className="pointer-events-none absolute inset-x-0 top-3 z-[500] mx-auto w-fit rounded-full bg-ink px-4 py-2 text-sm font-semibold text-surface shadow-pop">Click where you are on the map</div>}
              {loc && (
                <Suspense fallback={mapFallback}>
                  <Map3D you={label !== 'pick' ? loc : null} accuracy={label === 'live' || label.startsWith('from your phone') ? accuracy : null}
                    focus={{ center: sel ? [sel.lat, sel.lon] : loc, zoom: sel ? 16.5 : label === 'pick' ? 5 : 13.5 }}
                    onPick={picking ? (lat, lon) => { const l = [lat, lon]; setPicking(false); setLoc(l); setAccuracy(null); setLabel('Location set on the map'); setUpdated(new Date()); lastSearch.current = l; search(...l) } : null}
                    markers={places.map((p, i) => ({ id: i, lat: p.lat, lon: p.lon, color: CAT[p.category].color, size: p === sel ? 20 : 14,
                      title: p.name, sub: `${CAT[p.category].label} · ${fmtKm(p.distance_km)} · ${p.status.label}`, onClick: () => setSel(p) }))} />
                </Suspense>
              )}
            </div>
            <div className="flex flex-wrap gap-3 border-t border-line px-4 py-2.5 text-xs text-muted">
              {Object.entries(CAT).map(([k, v]) => <span key={k} className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full" style={{ background: v.color }} />{v.label} {data?.counts?.[k] ? `(${data.counts[k]})` : ''}</span>)}
            </div>
          </Card>

          <Card className="flex max-h-[860px] flex-col">
            <CardHeader icon={Stethoscope} title={busy === 'places' ? 'Searching nearby…' : `${places.length} of ${enriched.length} places`} subtitle={data ? `OpenStreetMap (${data.source}) · tap a place for full details` : 'Loading'}
              action={<select value={sort} onChange={(e) => setSort(e.target.value)} className="input w-36 py-1.5 text-xs" aria-label="Sort"><option value="distance">Nearest first</option><option value="name">Name A–Z</option></select>} />
            <div className="space-y-2 border-b border-line px-4 py-3">
              <div className="overflow-x-auto"><Segmented value={filter} onChange={setFilter} options={FILTERS} /></div>
              <div className="flex flex-wrap gap-1.5">
                {[['open', 'Open now', Clock], ['emergency', 'Emergency / 24h', Siren], ['phone', 'Has phone', Phone], ['wheelchair', 'Wheelchair', Accessibility]].map(([k, l, I]) => (
                  <button key={k} onClick={() => toggleFlag(k)} className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset transition ${flags[k] ? 'bg-brand-600 text-white ring-brand-600' : 'bg-surface text-ink2 ring-line hover:bg-subtle'}`}><I className="h-3 w-3" />{l}</button>
                ))}
              </div>
            </div>
            <div className="flex-1 space-y-2 overflow-y-auto p-3">
              {busy && [...Array(5)].map((_, i) => <Skeleton key={i} className="h-28" />)}
              {!busy && places.length === 0 && (
                <EmptyState icon={Search} title="Nothing matches" text="Try clearing filters, a larger radius, or Google Maps."
                  action={<a href={gmaps(filter === 'pharmacy' ? 'pharmacy' : filter === 'hospital' ? 'hospital' : 'dermatologist')} target="_blank" rel="noreferrer"><Button variant="secondary"><ExternalLink className="h-4 w-4" /> Search Google Maps</Button></a>} />
              )}
              {!busy && places.map((p, i) => {
                const c = CAT[p.category]
                const Icon = c.icon
                const e = eta(p.distance_km)
                return (
                  <div key={i} onMouseEnter={() => setSel(p)} onClick={() => setDetail(p)} className={`cursor-pointer rounded-xl border p-3.5 transition hover:border-brand-300 hover:shadow-sm ${sel === p ? 'border-brand-500 bg-accent-soft/40' : 'border-line'}`}>
                    <div className="flex items-start gap-3">
                      <div className="flex h-10 w-10 flex-none items-center justify-center rounded-xl" style={{ background: `${c.color}18`, color: c.color }}><Icon className="h-[18px] w-[18px]" /></div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-start justify-between gap-2">
                          <p className="font-semibold leading-snug text-ink">{p.name}</p>
                          <div className="text-right"><p className="whitespace-nowrap text-sm font-bold tabular-nums text-ink">{fmtKm(p.distance_km)}</p><p className="whitespace-nowrap text-[11px] text-muted">~{e.drive} 🚗</p></div>
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5">
                          <Badge tone={p.category === 'dermatology' ? 'accent' : 'neutral'}>{c.label}</Badge>
                          {p.emergency && <Badge tone="red"><Siren className="h-3 w-3" />Emergency</Badge>}
                          <OpenBadge hours={p.opening_hours} />
                          {p.wheelchair === 'yes' && <Accessibility className="h-3.5 w-3.5 text-muted" aria-label="Wheelchair accessible" />}
                        </div>
                        {p.specialities.length > 0 && <p className="mt-1 truncate text-xs capitalize text-muted">{p.specialities.slice(0, 4).join(' · ')}</p>}
                        {p.address && <p className="mt-1 truncate text-xs text-muted">{p.address}</p>}
                        <div className="mt-2.5 flex flex-wrap gap-1.5" onClick={(ev) => ev.stopPropagation()}>
                          <a href={p.directions_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-md bg-brand-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-brand-700"><Navigation className="h-3 w-3" /> Directions</a>
                          {p.phones[0] && <a href={tel(p.phones[0])} className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-emerald-700"><Phone className="h-3 w-3" /> Call</a>}
                          <button onClick={() => setDetail(p)} className="inline-flex items-center gap-1 rounded-md bg-surface px-2.5 py-1 text-xs font-medium text-ink2 ring-1 ring-line hover:bg-subtle">Details</button>
                        </div>
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
            <p className="border-t border-line px-4 py-2.5 text-[11px] text-muted">Data © OpenStreetMap contributors. Travel times are estimates from straight-line distance. Always call ahead to confirm.</p>
          </Card>
        </div>
      )}
      {detail && <PlaceDetail p={detail} here={loc} onClose={() => setDetail(null)} />}
    </div>
  )
}
