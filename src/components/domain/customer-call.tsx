import { ActionButton } from '@/components/forms/action-button'
import { callNoAction, callYesAction } from '@/server/modules/orders-and-state-machine/call-actions'

/** The question to ask on the phone before going, and the two things that can come of it. */
export function CustomerCall({ orderId, who }: { orderId: string; who: string }) {
  return (
    <div className="space-y-3 rounded-[1.1rem] bg-accent-50 p-4" data-testid="customer-call">
      <p>
        <b className="block">Call {who} before you go</b>
        Ask if they are at this place now, or can be there by the time you arrive.
      </p>
      <ActionButton
        action={callYesAction}
        fields={{ orderId }}
        label="Yes, they can receive it"
        pendingLabel="Saving…"
        variant="primary"
        size="lg"
        className="w-full"
      />
      <details>
        <summary className="touch-target inline-flex cursor-pointer items-center font-semibold text-brand-700">
          They cannot, or nobody picks
        </summary>
        <div className="space-y-2 pt-1">
          <p>The order is cancelled, and the shop and the customer are told.</p>
          <ActionButton
            action={callNoAction}
            fields={{ orderId }}
            label="Cancel this delivery"
            pendingLabel="Cancelling…"
            variant="danger"
          />
        </div>
      </details>
    </div>
  )
}
