'use client'
import { useState } from 'react'
import { AreaSelect } from '@/components/domain/area-select'
import { Chip, ChoiceGroup } from '@/components/ui/choice'
import { Input } from '@/components/ui/fields'
import {
  needsPlate,
  VEHICLES,
  type RiderDetails,
} from '@/server/modules/riders/rider-details'
import type { Area } from '@/server/modules/shop/types'

/** How and where a rider rides. The same boxes stand on the sign-up page and on the application page. */
export function RiderFields({
  state,
  areas,
  start,
}: {
  state: { field?: string; error?: string }
  areas: Area[]
  start?: { [K in keyof RiderDetails]?: RiderDetails[K] | null }
}) {
  const [vehicle, setVehicle] = useState<string>(start?.vehicle ?? '')
  const at = (field: string) => (state.field === field ? state.error : undefined)
  return (
    <>
      <ChoiceGroup field="vehicle" legend="What do you ride?" error={at('vehicle')}>
        <div className="flex flex-wrap gap-2">
          {VEHICLES.map((v) => (
            <Chip
              key={v.value}
              type="radio"
              name="vehicle"
              value={v.value}
              checked={vehicle === v.value}
              onChange={() => setVehicle(v.value)}
            >
              {v.label}
            </Chip>
          ))}
        </div>
      </ChoiceGroup>
      {needsPlate(vehicle) && (
        <Input
          label="Plate number"
          name="plate"
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          placeholder="KTN 123 QA"
          maxLength={15}
          required
          defaultValue={start?.plate ?? undefined}
          error={at('plate')}
        />
      )}
      <AreaSelect
        areas={areas}
        label="Area you usually ride in"
        name="areaId"
        required
        defaultValue={start?.areaId ?? ''}
        hint="You can take deliveries in every other area too."
        error={at('areaId')}
      />
    </>
  )
}
