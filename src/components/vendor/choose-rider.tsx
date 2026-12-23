'use client'
import { useForm } from '@/components/forms/use-form'
import { FormNote } from '@/components/forms/form-note'
import { Select } from '@/components/ui/fields'
import type { ActionState } from '@/server/modules/shared/action-helpers'
import { assignRiderAction } from '@/server/modules/vendors-and-catalogue/shop-actions'

/** For a shop with its own riders: who takes this one. It is saved as soon as a name is chosen. */
export function ChooseRider({
  orderId,
  riders,
  current,
}: {
  orderId: string
  riders: { rider_id: string; name: string; on_shift: boolean }[]
  current: string | null
}) {
  const { state, pending, form } = useForm<ActionState>(assignRiderAction, {})
  return (
    <form {...form} className="space-y-2" data-testid="assign-rider">
      <input type="hidden" name="orderId" value={orderId} />
      <Select
        label="Who takes it?"
        name="riderId"
        defaultValue={current ?? ''}
        disabled={pending}
        onChange={(e) => e.currentTarget.form?.requestSubmit()}
      >
        <option value="">Any of my riders</option>
        {riders.map((r) => (
          <option key={r.rider_id} value={r.rider_id}>
            {r.name}
            {r.on_shift ? ' (working now)' : ''}
          </option>
        ))}
      </Select>
      <FormNote error={state.error} message={state.message} />
    </form>
  )
}
