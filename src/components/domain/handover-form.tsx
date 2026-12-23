'use client'
import { SignaturePad } from '@/components/domain/signature-pad'
import { ActionForm } from '@/components/forms/action-form'
import { Input } from '@/components/ui/fields'
import { completePickupAction } from '@/server/modules/orders-and-state-machine/actions'

/** A customer collects an order and signs for it on the shop's phone. */
export function HandoverForm({ orderId }: { orderId: string }) {
  return (
    <ActionForm
      announce
      action={completePickupAction}
      submitLabel="Hand it over"
      pendingLabel="Checking…"
      variant="fresh"
    >
      <input type="hidden" name="orderId" value={orderId} />
      <input type="hidden" name="method" value="drawn" />
      <Input
        label="Code the customer shows you"
        name="code"
        autoComplete="off"
        autoCapitalize="characters"
        required
      />
      <Input label="Who is collecting?" name="recipient" autoComplete="off" required />
      <SignaturePad hint="Give them your phone. If the signature is not accepted, scan a code instead." />
    </ActionForm>
  )
}
