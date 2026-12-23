'use client'
import { ActionForm } from '@/components/forms/action-form'
import { Chip, ChoiceGroup } from '@/components/ui/choice'
import { Input } from '@/components/ui/fields'
import {
  correctRiderPayAction,
  payRiderAction,
  payShopAction,
} from '@/server/modules/payments/admin-actions'

const naira = (kobo: number) => String(kobo / 100)

/** Writes down a bank transfer that was made by hand. */
export function PaidForm({
  kind,
  id,
  balanceKobo,
}: {
  kind: 'shop' | 'rider'
  id: string
  balanceKobo: number
}) {
  return (
    <ActionForm
      action={kind === 'shop' ? payShopAction : payRiderAction}
      submitLabel="Write it down"
      variant="fresh"
      announce
    >
      <input type="hidden" name="id" value={id} />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Input
          label="How much did you send? (₦)"
          name="amount"
          inputMode="decimal"
          required
          defaultValue={naira(balanceKobo)}
        />
        <Input
          label="Note, if you like"
          name="note"
          maxLength={200}
          placeholder="Number of the transfer"
        />
      </div>
      <p className="text-sm text-muted">
        This does not move money. Send it from your bank first; here you only write it down, and
        they see it on their page.
      </p>
    </ActionForm>
  )
}

/** Something extra for a rider, or a mistake put right. */
export function CorrectPayForm({ id }: { id: string }) {
  return (
    <ActionForm action={correctRiderPayAction} submitLabel="Change the balance" announce>
      <input type="hidden" name="id" value={id} />
      <ChoiceGroup legend="What do you want to do?">
        <span className="flex flex-wrap gap-2">
          <Chip type="radio" name="way" value="add" defaultChecked>
            Add money
          </Chip>
          <Chip type="radio" name="way" value="take">
            Take money off
          </Chip>
        </span>
      </ChoiceGroup>
      <Input label="Amount (₦)" name="amount" inputMode="decimal" required placeholder="500" />
      <Input
        label="Why?"
        hint="The rider reads this."
        name="note"
        required
        minLength={5}
        maxLength={200}
      />
    </ActionForm>
  )
}
