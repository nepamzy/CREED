'use client'
import { RiderFields } from '@/components/domain/rider-fields'
import { FormNote } from '@/components/forms/form-note'
import { useForm } from '@/components/forms/use-form'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/fields'
import { saveRiderDetailsAction } from '@/server/modules/riders/actions'
import type { VehicleType } from '@/server/modules/riders/rider-details'
import type { ActionState } from '@/server/modules/shared/action-helpers'
import type { Area } from '@/server/modules/shop/types'

/** The rider keeps their own ride, plate, area and phone number up to date. */
export function RiderDetailsForm({
  areas,
  start,
  phone,
}: {
  areas: Area[]
  start: { vehicle: string | null; plate: string | null; areaId: string | null }
  phone: string
}) {
  const { state, pending, form } = useForm<ActionState>(saveRiderDetailsAction, {})
  return (
    <form {...form} className="space-y-5" noValidate>
      <FormNote error={state.field ? undefined : state.error} message={state.message} />
      <Input
        label="Phone number"
        name="phone"
        type="tel"
        inputMode="tel"
        autoComplete="tel"
        required
        defaultValue={phone}
        hint="Shops and customers call you on it during a delivery."
        error={state.field === 'phone' ? state.error : undefined}
      />
      <RiderFields
        state={state}
        areas={areas}
        start={{ ...start, vehicle: start.vehicle as VehicleType | null }}
      />
      <Button type="submit" size="lg" disabled={pending}>
        {pending ? 'Saving…' : 'Save'}
      </Button>
    </form>
  )
}
