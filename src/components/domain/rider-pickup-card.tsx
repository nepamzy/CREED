'use client'
import { HandoverChoice } from '@/components/domain/handover-choice'
import { PickupQrCard } from '@/components/domain/pickup-qr-card'
import { SignaturePad } from '@/components/domain/signature-pad'
import { ActionForm } from '@/components/forms/action-form'
import { vendorRiderPickupSignedAction } from '@/server/modules/riders/handoff-actions'

/** The shop hands an order to the rider: the rider signs on this phone, or scans the shop's code with their own. */
export function RiderPickupCard({ orderId }: { orderId: string }) {
  return (
    <HandoverChoice
      sign={
        <ActionForm
          announce
          action={vendorRiderPickupSignedAction}
          submitLabel="Hand it over"
          pendingLabel="Checking…"
          variant="fresh"
        >
          <input type="hidden" name="orderId" value={orderId} />
          <SignaturePad
            name="rider_signature"
            label="The rider signs here, with a finger"
            hint="Give them your phone. It has to look like the signature they saved. If it is not accepted, use a code."
          />
        </ActionForm>
      }
    >
      <PickupQrCard orderId={orderId} />
    </HandoverChoice>
  )
}
