import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, Barcode, Camera, CheckCircle2, CircleHelp, FlaskConical, Loader2, ShieldAlert, Sparkles, Trash2 } from 'lucide-react'
import { Button, Card, EmptyState, PageHeader, Segmented } from '../components/ui'
import { useToast } from '../context/ToastContext'
import { useAuth } from '../context/AuthContext'
import useAsync from '../hooks/useAsync'
import { errorMessage, ingredientApi } from '../utils/api'
import { fmtDate } from '../utils/classes'
import { feel } from '../utils/feel'
import BarcodeScanner from '../components/BarcodeScanner'

const SKIN = [['normal', 'Normal'], ['dry', 'Dry'], ['oily', 'Oily'], ['combination', 'Combination'], ['sensitive', 'Sensitive']]
const CONDS = [['acne', 'Acne'], ['rosacea', 'Rosacea'], ['eczema', 'Eczema'], ['pigmentation', 'Dark marks'], ['pregnancy', 'Pregnant']]
const LEVEL = {
  avoid: ['bg-red-500/12 text-red-700 dark:text-red-300', ShieldAlert, 'Avoid'],
  caution: ['bg-amber-500/14 text-amber-800 dark:text-amber-300', AlertTriangle, 'Caution'],
  good: ['bg-emerald-500/12 text-emerald-700 dark:text-emerald-300', Sparkles, 'Good for you'],
  ok: ['bg-subtle text-ink2', CheckCircle2, 'Fine'],
  unknown: ['bg-subtle text-muted', CircleHelp, 'Not in our list'],
}
const VERDICT = { avoid: 'from-red-500 to-rose-600', caution: 'from-amber-400 to-orange-500', good: 'from-emerald-500 to-teal-600', unknown: 'from-slate-400 to-slate-500' }

/** 10.0 product ingredient checker: photo of a cream's label (or typed list) -> suits your skin? allergens? */
export default function Ingredients() {
  const toast = useToast()
  const { user, refresh } = useAuth()
  const cam = useRef(null)
  const saved = (() => { try { return JSON.parse(localStorage.getItem('sf_skin_profile') || '{}') } catch { return {} } })()
  const [skin, setSkin] = useState(saved.skin || 'normal')
  const [conds, setConds] = useState(saved.conds || [])
  const [allergies, setAllergies] = useState(user?.allergies || '')
  const [name, setName] = useState('')
  const [text, setText] = useState('')
  const [reading, setReading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [res, setRes] = useState(null)
  const [scan, setScan] = useState(false)
  const [found, setFound] = useState(null)
  const hist = useAsync(() => ingredientApi.list(), [])
  useEffect(() => { try { localStorage.setItem('sf_skin_profile', JSON.stringify({ skin, conds })) } catch { /* private mode */ } }, [skin, conds])

  const read = async (file) => {
    if (!file) return
    setReading(true)
    try { const r = await ingredientApi.read(file); setText(r.text); toast.success('Label read', 'Check the text and correct any mistakes, then press Check.') } catch (e) { toast.error('Could not read the label', errorMessage(e)) } finally { setReading(false) }
  }
  const check = async (over) => {
    const body = { text, product_name: name || undefined, ...over }
    setBusy(true)
    try {
      if ((user?.allergies || '') !== allergies) { await ingredientApi.setAllergies(allergies); refresh?.() }
      const r = await ingredientApi.check({ text: body.text, product_name: body.product_name, skin_type: skin, conditions: conds })
      setRes(r); hist.reload()
      if (r.verdict === 'avoid') feel.error(); else feel.done()
      setTimeout(() => document.getElementById('ing-result')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60)
    } catch (e) { toast.error('Check failed', errorMessage(e)) } finally { setBusy(false) }
  }
  const fromBarcode = async (code) => {
    setScan(false); setBusy(true)
    try {
      const p = await ingredientApi.barcode(code)
      setFound(p); setName(p.product_name || ''); setText(p.ingredients)
      toast.success(p.product_name || 'Product found', `Ingredients from ${p.source}. Checking now…`)
      await check({ text: p.ingredients, product_name: p.product_name || undefined })
    } catch (e) { setBusy(false); setFound(null); toast.error('Product not found', errorMessage(e)) }
  }
  const open = async (id) => { try { setRes(await ingredientApi.get(id)) } catch (e) { toast.error('Not found', errorMessage(e)) } }
  const remove = async (id) => { try { await ingredientApi.remove(id); hist.reload() } catch (e) { toast.error('Not deleted', errorMessage(e)) } }
  const field = 'w-full rounded-2xl border border-line bg-surface px-3.5 py-2.5 text-[14px] text-ink outline-none focus:border-accent'
  const list = Array.isArray(hist.data) ? hist.data : []

  return (
    <div className="animate-fadein space-y-5" data-testid="ingredients-page">
      {scan && <BarcodeScanner onCode={fromBarcode} onClose={() => setScan(false)} />}
      <PageHeader title="Product checker" subtitle="Scan a cream's ingredient list: does it suit your skin, and does it contain allergens?" />
      <input ref={cam} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => { read(e.target.files?.[0]); e.target.value = '' }} />
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        <Card className="space-y-4 p-5">
          <div className="grid gap-2 sm:grid-cols-2">
            <Button onClick={() => setScan(true)} disabled={busy} data-testid="ing-barcode"><Barcode className="h-4 w-4" /> Scan the barcode</Button>
            <Button variant="secondary" onClick={() => cam.current?.click()} disabled={reading} data-testid="ing-scan">{reading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Camera className="h-4 w-4" />} {reading ? 'Reading the label…' : 'Photo of the ingredients'}</Button>
          </div>
          {found && (
            <div className="flex items-center gap-3 rounded-2xl bg-subtle p-2.5" data-testid="ing-found">
              {found.image ? <img src={found.image} alt="" className="h-12 w-12 flex-none rounded-xl bg-white object-contain" referrerPolicy="no-referrer" /> : <span className="flex h-12 w-12 flex-none items-center justify-center rounded-xl bg-surface"><Barcode className="h-5 w-5 text-muted" /></span>}
              <div className="min-w-0"><p className="truncate text-[14px] font-bold text-ink">{found.product_name || 'Product'}</p><p className="text-[12px] text-muted">Barcode {found.code} · from {found.source}</p></div>
            </div>
          )}
          <label className="block"><span className="text-xs font-semibold text-muted">Product name (optional)</span><input className={`${field} mt-1`} value={name} onChange={(e) => setName(e.target.value)} maxLength={120} placeholder="e.g. Daily face cream" /></label>
          <label className="block"><span className="text-xs font-semibold text-muted">Ingredients (from the photo, or type / paste them)</span>
            <textarea className={`${field} mt-1 min-h-[130px] font-mono text-[13px]`} value={text} onChange={(e) => setText(e.target.value)} maxLength={6000} placeholder="Aqua, Glycerin, Niacinamide, …" data-testid="ing-text" /></label>
          <Button size="lg" className="w-full" onClick={() => check()} disabled={busy || text.trim().length < 2} data-testid="ing-check">{busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <FlaskConical className="h-5 w-5" />} Check for my skin</Button>
        </Card>
        <Card className="space-y-4 p-5">
          <p className="text-sm font-bold text-ink">Your skin</p>
          <div className="overflow-x-auto"><Segmented options={SKIN} value={skin} onChange={setSkin} /></div>
          <div className="flex flex-wrap gap-2">
            {CONDS.map(([k, l]) => {
              const on = conds.includes(k)
              return <button key={k} type="button" aria-pressed={on} onClick={() => setConds((c) => (on ? c.filter((x) => x !== k) : [...c, k]))}
                className={`press rounded-full px-3.5 py-1.5 text-[13px] font-semibold ring-1 transition ${on ? 'bg-brand-600 text-white ring-accent' : 'bg-surface text-ink2 ring-line'}`}>{l}</button>
            })}
          </div>
          <label className="block"><span className="text-xs font-semibold text-muted">My allergies (saved in your profile)</span>
            <input className={`${field} mt-1`} value={allergies} onChange={(e) => setAllergies(e.target.value)} maxLength={300} placeholder="e.g. fragrance, linalool, lanolin" data-testid="ing-allergies" /></label>
        </Card>
      </div>

      {res && (
        <section id="ing-result" className="space-y-3 scroll-mt-24" data-testid="ing-result">
          <div className={`animate-pop rounded-[28px] bg-gradient-to-br ${VERDICT[res.verdict]} p-5 text-white shadow-pop sm:p-6`}>
            <p className="text-[11px] font-bold uppercase tracking-[.16em] text-white/80">{res.product_name || 'This product'}</p>
            <h2 className="mt-1 text-[26px] font-extrabold leading-tight" data-testid="ing-verdict">{res.title}</h2>
            <p className="mt-1 text-[14px] text-white/90">{res.count} ingredients · {res.recognised} known · {res.unknown} not in our list</p>
            {res.allergens?.length > 0 && <p className="mt-3 rounded-2xl bg-black/15 px-3 py-2 text-[13px] font-semibold">Allergens: {res.allergens.join(', ')}</p>}
            {res.helpful?.length > 0 && <p className="mt-2 text-[13px] text-white/90">Good for you: {res.helpful.join(', ')}</p>}
          </div>
          <Card className="divide-y divide-line">
            {res.ingredients.map((i) => {
              const [cls, Icon, word] = LEVEL[i.level] || LEVEL.ok
              return (
                <div key={`${i.position}-${i.text}`} className="flex items-start gap-3 p-3.5">
                  <span className="w-6 flex-none pt-0.5 text-right text-xs tabular-nums text-muted">{i.position}</span>
                  <div className="min-w-0 flex-1">
                    <p className="text-[14px] font-semibold text-ink">{i.name || i.text}{i.name && i.name.toLowerCase() !== i.text.toLowerCase() && <span className="ml-1.5 text-xs font-normal text-muted">({i.text})</span>}</p>
                    {i.what && <p className="text-[12.5px] text-muted">{i.what}</p>}
                    {i.notes?.length > 0 && <p className="mt-1 text-[12.5px] text-ink2">{i.notes.join(' · ')}</p>}
                  </div>
                  <span className={`inline-flex flex-none items-center gap-1 rounded-full px-2.5 py-1 text-[11.5px] font-bold ${cls}`}><Icon className="h-3.5 w-3.5" />{word}</span>
                </div>
              )
            })}
          </Card>
          <p className="px-1 text-[12px] text-muted">{res.note}</p>
        </section>
      )}

      <Card className="p-5">
        <p className="text-sm font-bold text-ink">Checked products</p>
        {!list.length ? <div className="mt-3"><EmptyState icon={FlaskConical} title="Nothing checked yet" text="Products you check are kept here." /></div> : (
          <ul className="mt-3 space-y-2">
            {list.map((p) => {
              const [cls, , word] = LEVEL[p.verdict === 'good' ? 'good' : p.verdict] || LEVEL.ok
              return (
                <li key={p.id} className="flex items-center gap-3 rounded-2xl bg-subtle p-3">
                  <button type="button" className="min-w-0 flex-1 text-left" onClick={() => open(p.id)}><p className="truncate text-sm font-bold text-ink">{p.product_name || 'Product'}</p><p className="text-xs text-muted">{p.title} · {fmtDate(p.created_at)}</p></button>
                  <span className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${cls}`}>{word}</span>
                  <button type="button" className="icon-btn h-9 w-9" aria-label="Delete" onClick={() => remove(p.id)}><Trash2 className="h-4 w-4" /></button>
                </li>
              )
            })}
          </ul>
        )}
      </Card>
    </div>
  )
}
