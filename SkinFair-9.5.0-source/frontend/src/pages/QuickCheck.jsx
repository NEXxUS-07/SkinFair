import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { AlertTriangle, ArrowLeft, Camera, ImagePlus, Loader2, WifiOff } from 'lucide-react'
import { Card, ClassBadge, Progress, RiskBadge } from '../components/ui'
import { useAuth } from '../context/AuthContext'
import { useT } from '../i18n'
import { CLASS_META } from '../utils/classes'
import { QUICK_METRICS, SKIN_METRICS, quickCheck, warmUp } from '../utils/quickcheck'

const pct = (v) => `${Math.round(v * 100)}%`

/** Offline quick check: a basic result on this device without any connection. */
export default function QuickCheck() {
  const t = useT()
  const { user } = useAuth()
  const [img, setImg] = useState(null)
  const [res, setRes] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const cam = useRef(null)
  const pick = useRef(null)
  useEffect(() => { warmUp() }, [])

  const run = async (file) => {
    if (!file) return
    setError(''); setRes(null); setBusy(true)
    setImg(URL.createObjectURL(file))
    try { setRes(await quickCheck(file)) } catch (e) { setError(`${t('The offline check could not run on this device.')} (${e?.message || e})`) } finally { setBusy(false) }
  }
  const lesion = res?.kind === 'lesion' || (res && !res.kind)
  const scores = lesion ? Object.entries(res.scores).sort((a, b) => b[1] - a[1]) : []
  const meta = lesion ? CLASS_META[res.top] : null

  return (
    <div className="min-h-screen bg-frame px-4 py-6">
      <div className="mx-auto max-w-xl space-y-5">
        <Link to={user ? '/' : '/connect'} className="inline-flex items-center gap-1.5 text-sm font-semibold text-muted hover:text-ink"><ArrowLeft className="h-4 w-4" /> {t('Back')}</Link>
        <div>
          <p className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-accent"><WifiOff className="h-3.5 w-3.5" /> {t('Works without internet')}</p>
          <h1 className="mt-1 text-3xl font-extrabold tracking-tight text-ink">{t('Offline quick check')}</h1>
          <p className="mt-2 text-[15px] text-muted">{t('A basic result on this phone, without a connection. For a full analysis with heatmaps, history and a report, connect to SkinFair.')}</p>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <button onClick={() => cam.current?.click()} className="flex flex-col items-center gap-2 rounded-3xl bg-brand-600 p-5 font-bold text-white shadow-glow"><Camera className="h-7 w-7" />{t('Take a photo')}</button>
          <button onClick={() => pick.current?.click()} className="flex flex-col items-center gap-2 rounded-3xl bg-surface p-5 font-bold text-ink ring-1 ring-line"><ImagePlus className="h-7 w-7" />{t('Choose a picture')}</button>
          <input ref={cam} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => run(e.target.files?.[0])} />
          <input ref={pick} type="file" accept="image/*" className="hidden" onChange={(e) => run(e.target.files?.[0])} />
        </div>
        {img && (
          <Card className="overflow-hidden">
            <img src={img} alt={t('Your picture')} className="aspect-square w-full object-cover" />
            <div className="space-y-4 p-5">
              {busy && <p className="flex items-center gap-2 font-semibold text-ink"><Loader2 className="h-5 w-5 animate-spin" /> {t('Checking on this phone…')}</p>}
              {error && <p className="text-sm text-red-600">{error}</p>}
              {res?.kind === 'not_skin' && (
                <p className="text-[15px] text-ink2" data-testid="offline-not-skin">{t('This does not look like skin. Take a close-up of the skin area, in good light.')}</p>
              )}
              {res?.kind === 'skin' && (
                <div data-testid="offline-skin">
                  <span className="inline-flex rounded-full bg-amber-100 px-3 py-1 text-xs font-bold uppercase tracking-wide text-amber-900 dark:bg-amber-500/15 dark:text-amber-200">{t('Offline quick check')} · {t('skin photo')}</span>
                  <p className="mt-3 text-[15px] text-ink2">{t('It looks most like')} <b>{res.conditions[0].name}</b> ({pct(res.conditions[0].probability)}).</p>
                  <ul className="mt-3 space-y-2">{res.conditions.map((c) => (
                    <li key={c.name} className="grid grid-cols-[1fr_90px_44px] items-center gap-3 text-xs"><span className="truncate text-ink2">{c.name}</span><Progress value={c.probability} /><span className="text-right tabular-nums text-muted">{pct(c.probability)}</span></li>
                  ))}</ul>
                </div>
              )}
              {lesion && (
                <>
                  <span className="inline-flex rounded-full bg-amber-100 px-3 py-1 text-xs font-bold uppercase tracking-wide text-amber-900 dark:bg-amber-500/15 dark:text-amber-200">{t('Offline quick check')}</span>
                  <div className="flex flex-wrap items-center gap-2"><ClassBadge cls={res.top} size="lg" /><RiskBadge risk={meta.risk} /></div>
                  <p className="text-[15px] text-ink2">{t('The model suggests')} <b>{meta.full}</b> ({pct(res.confidence)}).</p>
                  <ul className="space-y-2">{scores.map(([c, v]) => (
                    <li key={c} className="grid grid-cols-[130px_1fr_44px] items-center gap-3 text-xs"><span className="text-ink2">{CLASS_META[c].name}</span><Progress value={v} color={CLASS_META[c].color} /><span className="text-right tabular-nums text-muted">{pct(v)}</span></li>
                  ))}</ul>
                </>
              )}
            </div>
          </Card>
        )}
        <div className="flex gap-3 rounded-3xl bg-amber-50 p-4 text-sm text-amber-900 dark:bg-amber-500/10 dark:text-amber-100">
          <AlertTriangle className="mt-0.5 h-5 w-5 flex-none" />
          <p>{t('Less accurate than the full analysis')}: {t('moles and spots (dermoscopy)')} {pct(QUICK_METRICS.balanced_accuracy)} {t('balanced accuracy')}, {pct(QUICK_METRICS.melanoma_recall)} {t('of melanomas found on test images (full analysis 77%)')}{SKIN_METRICS ? <>; {t('everyday skin photos (24 conditions)')} {pct(SKIN_METRICS.balanced_accuracy)} {t('balanced accuracy')} ({t('full analysis')} {pct(SKIN_METRICS.full_balanced_accuracy)})</> : null}. {t('No pointer, heat map or "not sure" warning offline, and not a diagnosis. See a doctor about any spot that worries you.')}</p>
        </div>
      </div>
    </div>
  )
}
