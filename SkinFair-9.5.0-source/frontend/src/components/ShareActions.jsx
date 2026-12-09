import { useState } from 'react'
import { BellRing, Check, Copy, Mail, MessageCircle, Share2 } from 'lucide-react'
import { isNative, nativeShare } from '../utils/native'
import { useToast } from '../context/ToastContext'
import { downloadReminder, emailLink, FOLLOW_UP_DAYS, reportUrl, summaryText, whatsappLink } from '../utils/share'

/** Share via WhatsApp / email / copy link, and download a follow-up calendar reminder. */
export default function ShareActions({ r, compact = false, btnClass }) {
  const toast = useToast()
  const [copied, setCopied] = useState(false)
  const summary = summaryText(r)
  const link = r.id ? reportUrl(r.id) : null
  const body = link ? `${summary}\n\nFull report (requires SkinFair login): ${link}` : summary
  const risk = r.risk_level || 'low'
  const copy = async () => {
    try { await navigator.clipboard.writeText(body); setCopied(true); setTimeout(() => setCopied(false), 1500) } catch { toast.error('Copy failed') }
  }
  const remind = () => {
    const d = downloadReminder({ title: 'Skin check follow-up (SkinFair)', description: `${summary}${link ? `\n${link}` : ''}`, daysFromNow: FOLLOW_UP_DAYS[risk] })
    toast.success('Reminder downloaded', `Open the .ics file to add ${d.toLocaleDateString()} to your calendar`)
  }
  const btn = btnClass || 'inline-flex items-center gap-1.5 rounded-lg bg-surface px-3 py-1.5 text-xs font-medium text-ink2 ring-1 ring-inset ring-line hover:bg-subtle'
  return (
    <div className={`flex flex-wrap gap-2 ${compact ? '' : 'items-center'}`}>
      {isNative && <button onClick={() => nativeShare({ title: 'SkinFair skin analysis', text: body }).catch(() => {})} className={btn}><Share2 className="h-3.5 w-3.5 text-accent" /> Share…</button>}
      <a href={whatsappLink(body)} target="_blank" rel="noreferrer" className={btn}><MessageCircle className="h-3.5 w-3.5 text-emerald-600" /> WhatsApp</a>
      <a href={emailLink('SkinFair skin analysis', body)} className={btn}><Mail className="h-3.5 w-3.5 text-accent" /> Email</a>
      <button onClick={copy} className={btn}>{copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />} {copied ? 'Copied' : 'Copy'}</button>
      <button onClick={remind} className={btn}><BellRing className="h-3.5 w-3.5 text-amber-500" /> Remind me in {FOLLOW_UP_DAYS[risk] >= 60 ? '3 months' : FOLLOW_UP_DAYS[risk] >= 30 ? '6 weeks' : '2 weeks'}</button>
    </div>
  )
}
