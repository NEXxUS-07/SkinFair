import { PaymentAdmin } from '../Plans'

/** 10.3: payments (Razorpay / Stripe / test) in the admin panel, with the Razorpay guide. */
export default function Payments() {
  return <div className="max-w-3xl" data-testid="admin-payments"><PaymentAdmin /></div>
}
