import { Icon } from '@/components/ui/icons'
import { formatNaira } from '@/lib/money'
import type { PaymentView } from '@/server/modules/payments/pay-on-delivery'

function Line({ label, kobo, paid }: { label: string; kobo: number; paid: boolean }) {
  return (
    <li className="flex items-center gap-2.5">
      <span
        className={`grid size-6 shrink-0 place-items-center rounded-full ${paid ? 'bg-leaf-600 text-white' : 'border-2 border-line'}`}
      >
        {paid && <Icon name="check" size={16} />}
      </span>
      <span className="flex-1">
        {label} {formatNaira(kobo)}
      </span>
      <b className={paid ? 'text-leaf-600' : 'text-muted'}>{paid ? 'Paid' : 'Not paid yet'}</b>
    </li>
  )
}

/** For the rider and the shop: the two payments of a delivery, each with its tick. Nothing for an order with one payment. */
export function PaymentTicks({ view }: { view: PaymentView }) {
  if (!view?.pay_at_door || view.fee_kobo <= 0 || view.fee_kobo >= view.total_kobo) return null
  return (
    <ul aria-label="Payments" className="space-y-2 rounded-2xl bg-surface px-4 py-3">
      <Line label="Delivery fee" kobo={view.fee_kobo} paid={view.fee_paid} />
      <Line label="The goods" kobo={view.total_kobo - view.fee_kobo} paid={view.paid} />
    </ul>
  )
}
