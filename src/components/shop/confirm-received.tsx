import Link from '@/components/ui/link'
import { ActionForm } from '@/components/forms/action-form'
import { ButtonLink } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/fields'
import { formatNaira } from '@/lib/money'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import {
  confirmDeliveryByQrAction,
  confirmPickupByQrAction,
} from '@/server/modules/orders-and-state-machine/qr-actions'

/** Where a customer lands after scanning the rider's or the shop's code: one look at the order, one tick, done. `code` is `<order id>.<token>`. */
export async function ConfirmReceived({ code, by }: { code: string; by: 'rider' | 'shop' }) {
  const [orderId = '', token = ''] = decodeURIComponent(code).split('.')
  const { data: order } = await (
    await createSupabaseServerClient()
  )
    .from('orders')
    .select('id, order_number, status, total_kobo, vendor_name')
    .eq('id', orderId)
    .maybeSingle()
  const waiting =
    by === 'rider' ? ['ARRIVAL_DETECTED', 'AWAITING_RECIPIENT_PROOF'] : ['PICKUP_AWAITING_HANDOVER']
  if (!order || !waiting.includes(order.status))
    return (
      <div className="mx-auto max-w-lg">
        <h1 className="text-3xl font-bold">
          {order ? 'Nothing to confirm right now' : 'We could not find that order'}
        </h1>
        <p className="mb-6 mt-2 text-muted">
          {order
            ? 'This order is already finished, or it is not at your door yet.'
            : 'Sign in with the account that placed the order, then scan the code again.'}
        </p>
        <ButtonLink href={order ? `/orders/${order.id}` : '/orders'}>
          {order ? 'Go to the order' : 'My orders'}
        </ButtonLink>
      </div>
    )
  return (
    <div className="mx-auto max-w-lg">
      <h1 className="text-3xl font-bold">Do you have everything?</h1>
      <p className="mb-6 mt-2 text-lg text-muted">
        {order.vendor_name}, {formatNaira(order.total_kobo)}, order {order.order_number}
      </p>
      <ActionForm
        announce
        action={by === 'rider' ? confirmDeliveryByQrAction : confirmPickupByQrAction}
        submitLabel="Yes, I have my order"
        pendingLabel="One moment…"
        size="lg"
      >
        <input type="hidden" name="orderId" value={order.id} />
        <input type="hidden" name="token" value={token} />
        <Checkbox
          label={`I opened it, everything is there and nothing is broken. This ends the ${by === 'rider' ? 'delivery' : 'order'}.`}
          name="confirm"
          required
        />
      </ActionForm>
      <p className="mt-5">
        Something missing or wrong? Do not confirm.{' '}
        <Link className="font-bold text-brand-700 underline" href={`/orders/${order.id}/help`}>
          Tell us first
        </Link>
      </p>
    </div>
  )
}
