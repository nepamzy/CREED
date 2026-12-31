import { ActionForm } from '@/components/forms/action-form'
import { Alert } from '@/components/ui/alert'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/fields'
import { formatNaira } from '@/lib/money'
import { lagosDateTime } from '@/lib/time'
import { freeOrderAction, holdOrderAction } from '@/server/modules/guard/actions'

export type OrderHoldState = {
  held: { reason: string; at: string } | null
  reported: boolean
  sent_kobo: number
  splits: boolean
}

/** Keeps the shop from being paid for this one order. */
export function OrderHold({
  orderId,
  shop,
  state,
}: {
  orderId: string
  shop: string
  state: OrderHoldState
}) {
  return (
    <Card>
      <h2 className="mb-3 text-lg font-bold">Payment to {shop} for this order</h2>
      {state.sent_kobo > 0 ? (
        <Alert tone="warning" className="mb-3">
          Paystack already sent {formatNaira(state.sent_kobo)} to the shop’s bank when the customer
          paid. A hold cannot stop that part.
        </Alert>
      ) : (
        state.splits && (
          <p className="mb-3 text-sm text-muted">
            When a customer pays this shop’s order online, Paystack sends the shop its share at
            once. A hold cannot stop that.
          </p>
        )
      )}
      {state.reported && (
        <p className="mb-3">A report is open, so this order is not paid until it is closed.</p>
      )}
      {state.held ? (
        <>
          <p className="mb-3 font-semibold">
            On hold since {lagosDateTime(state.held.at)}: {state.held.reason}
          </p>
          <ActionForm action={freeOrderAction} submitLabel="Let it be paid" variant="secondary">
            <input type="hidden" name="orderId" value={orderId} />
          </ActionForm>
        </>
      ) : (
        <ActionForm action={holdOrderAction} submitLabel="Hold payment">
          <input type="hidden" name="orderId" value={orderId} />
          <Input label="Why" name="reason" required maxLength={300} />
        </ActionForm>
      )}
    </Card>
  )
}
