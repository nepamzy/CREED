'use client'
import { useForm } from '@/components/forms/use-form'
import { FormNote } from '@/components/forms/form-note'
import { Select } from '@/components/ui/fields'
import type { ActionState } from '@/server/modules/shared/action-helpers'
import { setDeliveryRiderAction } from '@/server/modules/vendors-and-catalogue/shop-actions'

/** Who receives the delivery fee when a customer pays. It is saved as soon as a name is chosen. */
export function DeliveryMoney({
  team,
  paid,
}: {
  team: { rider_id: string; name: string }[]
  paid: { rider_id: string | null; has_bank: boolean; splitting: boolean }
}) {
  const { state, pending, form } = useForm<ActionState>(setDeliveryRiderAction, {})
  const chosen = team.find((r) => r.rider_id === paid.rider_id)
  return (
    <form {...form} className="space-y-3">
      <Select
        label="Which rider gets the delivery fee?"
        name="riderId"
        defaultValue={paid.rider_id ?? ''}
        disabled={pending}
        onChange={(e) => e.currentTarget.form?.requestSubmit()}
      >
        {team.length > 1 && <option value="">Choose a rider</option>}
        {team.map((r) => (
          <option key={r.rider_id} value={r.rider_id}>
            {r.name}
          </option>
        ))}
      </Select>
      <p className="text-muted">
        {!chosen
          ? 'The delivery fee is paid to your shop with your sales.'
          : !paid.has_bank
            ? `${chosen.name} has not added a bank account yet, so the fee comes to your shop for now.`
            : !paid.splitting
              ? 'For now the fee comes to your shop with your sales.'
              : `${chosen.name} receives the fee when a customer pays online.`}
      </p>
      <FormNote error={state.error} message={state.message} />
    </form>
  )
}
