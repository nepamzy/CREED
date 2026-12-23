'use client'
import { useState } from 'react'
import { FormNote } from '@/components/forms/form-note'
import { useForm } from '@/components/forms/use-form'
import { Button } from '@/components/ui/button'
import { Chip, ChoiceCard, ChoiceGroup } from '@/components/ui/choice'
import { Select } from '@/components/ui/fields'
import { formatNaira } from '@/lib/money'
import type { ActionState } from '@/server/modules/shared/action-helpers'
import { buyBoostAction } from '@/server/modules/vendors-and-catalogue/promote-actions'

const DAYS = [1, 3, 7, 14, 30]

/** Pays for a place at the top of the lists. The price is written out before anything is paid. */
export function SponsorForm({
  items,
  itemId,
  dayPriceKobo,
  balanceKobo,
}: {
  /** what can be chosen; not needed when the item is already known */
  items?: { id: string; name: string }[]
  itemId?: string
  dayPriceKobo: number
  balanceKobo: number
}) {
  const { state, pending, form } = useForm<ActionState>(buyBoostAction, {})
  const [days, setDays] = useState(3)
  const cost = days * dayPriceKobo
  const enough = balanceKobo >= cost
  return (
    <form {...form} className="space-y-4">
      {itemId ? (
        <input type="hidden" name="productId" value={itemId} />
      ) : (
        <Select
          label="Which item?"
          name="productId"
          defaultValue=""
          required
          error={state.field === 'productId' ? state.error : undefined}
        >
          <option value="" disabled>
            Choose an item
          </option>
          {(items ?? []).map((i) => (
            <option key={i.id} value={i.id}>
              {i.name}
            </option>
          ))}
        </Select>
      )}
      <ChoiceGroup
        legend="For how long?"
        field="days"
        hint={`${formatNaira(dayPriceKobo)} a day.`}
        error={state.field === 'days' ? state.error : undefined}
      >
        <div className="flex flex-wrap gap-2">
          {DAYS.map((d) => (
            <Chip
              key={d}
              type="radio"
              name="days"
              value={d}
              checked={days === d}
              onChange={() => setDays(d)}
            >
              {d} {d === 1 ? 'day' : 'days'}
            </Chip>
          ))}
        </div>
      </ChoiceGroup>
      <ChoiceGroup legend="How do you pay?">
        <div className="space-y-2.5">
          <ChoiceCard
            key={enough ? 'yes' : 'no'}
            name="pay"
            value="balance"
            title="From what you earned"
            defaultChecked={enough}
            disabled={!enough}
            className={enough ? undefined : 'pointer-events-none opacity-60'}
          >
            {enough
              ? `You have ${formatNaira(balanceKobo)}. We take ${formatNaira(cost)} from it.`
              : `You have ${formatNaira(balanceKobo)}, which is not enough for ${formatNaira(cost)}.`}
          </ChoiceCard>
          <ChoiceCard
            key={enough ? 'card-no' : 'card-yes'}
            name="pay"
            value="card"
            title="With card or bank transfer"
            defaultChecked={!enough}
          >
            On the Paystack page. Their fee is added.
          </ChoiceCard>
        </div>
      </ChoiceGroup>
      <FormNote error={state.field ? undefined : state.error} message={state.message} />
      <Button type="submit" disabled={pending}>
        {pending ? 'One moment…' : `Put it at the top for ${formatNaira(cost)}`}
      </Button>
    </form>
  )
}
