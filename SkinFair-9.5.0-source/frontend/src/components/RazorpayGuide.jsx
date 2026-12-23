import { useState } from 'react'
import { CheckCircle2, ChevronDown, ExternalLink } from 'lucide-react'

const STEPS = [
  ['Make a Razorpay account', 'Sign up at dashboard.razorpay.com with your business email and phone. You can start in Test mode straight away.', 'https://dashboard.razorpay.com/signup'],
  ['Finish KYC (for real money)', 'Account & Settings > Business details: PAN, business type, bank account. Razorpay approves it in 1–3 working days. Test mode works without it.'],
  ['Turn on Payment Links', 'Payment Links are on by default. If not, open Payment Links in the left menu once. SkinFair uses them, so no website or webhook is needed.', 'https://dashboard.razorpay.com/app/paymentlinks'],
  ['Create API keys', 'Account & Settings > API Keys > Generate key. Copy the Key Id (rzp_test_… or rzp_live_…) and the Key Secret. The secret is shown only once.', 'https://dashboard.razorpay.com/app/website-app-settings/api-keys'],
  ['Paste them below and Save', 'Choose Razorpay, paste the Key Id and Key Secret, set the fee and plans, then Save. The secret is stored encrypted on this server only.'],
  ['Press "Test the keys"', 'SkinFair asks Razorpay if the keys work. Nothing is charged.'],
  ['Try one payment', 'With rzp_test_ keys, open Plans and pay with Razorpay test card 4111 1111 1111 1111 (any future date, any CVV) or UPI success@razorpay.'],
  ['Go live', 'After KYC is approved, switch the dashboard to Live mode, generate live keys, paste them here, Save, and turn on "Payments switched on".'],
]

/** 10.3: step-by-step Razorpay set-up for the admin, ticks the steps SkinFair can see are done. */
export default function RazorpayGuide({ f }) {
  const [open, setOpen] = useState(!f?.razorpay_secret_set)
  const done = [false, String(f?.razorpay_key_id || '').startsWith('rzp_live_'), false, !!f?.razorpay_key_id, !!(f?.razorpay_key_id && f?.razorpay_secret_set), !!f?.checked, false, !!f?.enabled_setting && String(f?.razorpay_key_id || '').startsWith('rzp_live_')]
  return (
    <div className="rounded-2xl border border-line bg-subtle/60" data-testid="rzp-guide">
      <button type="button" onClick={() => setOpen((o) => !o)} className="flex w-full items-center gap-2 px-4 py-3 text-left" aria-expanded={open}>
        <span className="flex-1 text-[14px] font-extrabold text-ink">Razorpay set-up guide <span className="font-semibold text-muted">· {done.filter(Boolean).length}/{STEPS.length} done</span></span>
        <ChevronDown className={`h-4 w-4 text-muted transition ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <ol className="space-y-2.5 px-4 pb-4">
          {STEPS.map(([t, d, url], i) => (
            <li key={t} className="flex gap-3">
              {done[i] ? <CheckCircle2 className="mt-0.5 h-5 w-5 flex-none text-emerald-600" /> : <span className="mt-0.5 flex h-5 w-5 flex-none items-center justify-center rounded-full bg-accent text-[11px] font-extrabold text-white">{i + 1}</span>}
              <div className="min-w-0">
                <p className="text-[13.5px] font-bold text-ink">{t}</p>
                <p className="text-[12.5px] leading-snug text-ink2">{d}</p>
                {url && <a href={url} target="_blank" rel="noreferrer" className="mt-0.5 inline-flex items-center gap-1 text-[12.5px] font-bold text-accent">Open <ExternalLink className="h-3 w-3" /></a>}
              </div>
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}
