'use client'
import { useState } from 'react'
import { FormNote } from '@/components/forms/form-note'
import { useForm } from '@/components/forms/use-form'
import { Button } from '@/components/ui/button'
import { Chip, ChoiceGroup } from '@/components/ui/choice'
import { Checkbox, Input } from '@/components/ui/fields'
import type { ActionState } from '@/server/modules/shared/action-helpers'
import { savePromoAction } from '@/server/modules/vendors-and-catalogue/promote-actions'
import type { PromoKind } from '@/server/modules/vendors-and-catalogue/promo-details'

const KINDS: [PromoKind, string][] = [
  ['percent', 'A percentage off'],
  ['amount', 'Money off'],
  ['free_delivery', 'Free delivery'],
]
const DAYS: [string, string][] = [
  ['7', 'A week'],
  ['14', '2 weeks'],
  ['30', 'A month'],
  ['', 'Until I stop it'],
]

/** Makes a promo code, for a shop or for Creed itself. */
export function PromoForm({ owner }: { owner: 'shop' | 'creed' }) {
  const { state, pending, form } = useForm<ActionState>(savePromoAction, {}, { clear: true })
  const [kind, setKind] = useState<PromoKind>('percent')
  const [code, setCode] = useState('')
  const at = (f: string) => (state.field === f ? state.error : undefined)
  return (
    <form {...form} noValidate className="space-y-5">
      <input type="hidden" name="owner" value={owner} />
      <Input
        label="The code"
        name="code"
        value={code}
        onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
        maxLength={20}
        required
        autoComplete="off"
        autoCapitalize="characters"
        placeholder="KASUWA10"
        hint="Short and easy to say. Customers type it before they pay."
        error={at('code')}
      />
      <ChoiceGroup legend="What do they get?" field="kind" error={at('kind')}>
        <div className="flex flex-wrap gap-2">
          {KINDS.map(([v, label]) => (
            <Chip
              key={v}
              type="radio"
              name="kind"
              value={v}
              checked={kind === v}
              onChange={() => setKind(v)}
            >
              {label}
            </Chip>
          ))}
        </div>
      </ChoiceGroup>
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
        {kind === 'percent' && (
          <Input
            label="How many percent off?"
            name="percent"
            inputMode="numeric"
            placeholder="10"
            required
            error={at('percent')}
          />
        )}
        {kind === 'amount' && (
          <Input
            label="How much off? (₦)"
            name="amount"
            inputMode="decimal"
            placeholder="500"
            required
            error={at('amount')}
          />
        )}
        {kind !== 'amount' && (
          <Input
            label="At most (₦, optional)"
            name="maxDiscount"
            inputMode="decimal"
            placeholder="2000"
            hint="So that one big order does not cost you too much."
            error={at('maxDiscount')}
          />
        )}
        <Input
          label={kind === 'amount' ? 'Smallest order (₦)' : 'Smallest order (₦, optional)'}
          name="minSpend"
          inputMode="decimal"
          placeholder="5000"
          error={at('minSpend')}
        />
        <Input
          label="How many times can it be used? (optional)"
          name="maxUses"
          inputMode="numeric"
          placeholder="100"
          hint="Leave empty for no limit."
          error={at('maxUses')}
        />
      </div>
      <ChoiceGroup legend="For how long?" field="days" error={at('days')}>
        <div className="flex flex-wrap gap-2">
          {DAYS.map(([v, label]) => (
            <Chip key={label} type="radio" name="days" value={v} defaultChecked={v === '14'}>
              {label}
            </Chip>
          ))}
        </div>
      </ChoiceGroup>
      <div>
        <Checkbox label="Only for a customer’s first order on Creed" name="firstOnly" />
        <Checkbox label="A customer can use it again and again" name="again" />
      </div>
      <FormNote error={state.field ? undefined : state.error} message={state.message} />
      <Button type="submit" disabled={pending}>
        {pending ? 'Making it…' : code.length >= 3 ? `Start ${code}` : 'Start the code'}
      </Button>
    </form>
  )
}
