import { ActionForm } from '@/components/forms/action-form'
import { Alert } from '@/components/ui/alert'
import { confirmPaymentAction } from '@/server/modules/payments/actions'

/** "I have paid already": Creed asks Paystack there and then. For one order, or for all orders of a checkout. */
export function CheckPayment({ orderId, checkoutId }: { orderId?: string; checkoutId?: string }) {
  return (
    <ActionForm
      action={confirmPaymentAction}
      submitLabel="I have paid already"
      pendingLabel="Asking Paystack…"
      variant="secondary"
      size="lg"
    >
      {orderId && <input type="hidden" name="orderId" value={orderId} />}
      {checkoutId && <input type="hidden" name="checkoutId" value={checkoutId} />}
    </ActionForm>
  )
}

/** Back from Paystack, and the money is not there yet. */
export const StillOnItsWay = () => (
  <Alert tone="warning" title="We do not see your payment yet" className="mb-4" plain>
    If money left your account, do not pay again. A bank transfer can take a few minutes. We keep
    asking Paystack, and you can ask with “I have paid already”.
  </Alert>
)
