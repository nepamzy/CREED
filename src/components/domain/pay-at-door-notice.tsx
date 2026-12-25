import { Alert } from '@/components/ui/alert'
import { formatNaira } from '@/lib/money'
import { PaymentTicks } from './payment-ticks'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import type { PaymentView } from '@/server/modules/payments/pay-on-delivery'

const paymentOf = async (order: string) =>
  (await (await createSupabaseServerClient()).rpc('order_payment_view', { p_order: order }))
    .data as PaymentView

/**
 * For the person who hands an order over: when the customer pays on the spot, say so, and say whether the money has come in.
 * The database refuses the handover until it has.
 */
export async function PayAtDoorNotice({ orderId }: { orderId: string }) {
  const v = await paymentOf(orderId)
  if (!v?.pay_at_door) return null
  return (
    <div className="space-y-3">
      <PaymentTicks view={v} />
      {v.paid ? (
        <Alert tone="success" title="Paid">
          We have the customer’s {formatNaira(v.total_kobo)}. You can hand it over.
        </Alert>
      ) : (
        <Alert tone="warning" title={`The customer pays ${formatNaira(v.amount_kobo)} now`}>
          They open the order in their app and tap Pay. Keep the parcel until this turns into
          “Paid”; it changes by itself.
        </Alert>
      )}
    </div>
  )
}

/**
 * On the rider's phone: the handover stays hidden until the customer has paid. The page looks again by itself, so the steps appear
 * as soon as the money is in.
 */
export async function RiderPaymentGate({
  orderId,
  children,
}: {
  orderId: string
  children: React.ReactNode
}) {
  const v = await paymentOf(orderId)
  if (v?.pay_at_door && !v.paid)
    return (
      <Alert tone="warning" title={`The customer pays ${formatNaira(v.amount_kobo)} now`}>
        They open the order in their app and tap Pay. Take no cash. Keep the parcel until the
        signature appears here; it comes by itself when the money is in.
      </Alert>
    )
  return (
    <>
      {v?.pay_at_door && (
        <Alert tone="success" title="Paid">
          We have the customer’s {formatNaira(v.total_kobo)}. Now they sign for the parcel.
        </Alert>
      )}
      {children}
    </>
  )
}

/** On the rider's card for the whole trip: which of the two payments has come. */
export async function RiderPaymentTicks({ orderId }: { orderId: string }) {
  return <PaymentTicks view={await paymentOf(orderId)} />
}
