'use client'
import { ActionForm } from '@/components/forms/action-form'
import { Input } from '@/components/ui/fields'
import { unlockVendorBankAction } from '@/server/modules/vendors-and-catalogue/bank-actions'

/** Takes a shop's bank account off its record so that the owner can enter it again. */
export function UnlockVendorBankForm({ vendorId }: { vendorId: string }) {
  return (
    <ActionForm
      action={unlockVendorBankAction}
      announce
      submitLabel="Clear the bank account"
      pendingLabel="Clearing…"
      variant="secondary"
    >
      <input type="hidden" name="vendorId" value={vendorId} />
      <Input label="Why?" name="reason" required minLength={5} maxLength={300} />
    </ActionForm>
  )
}
