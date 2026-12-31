'use client'
import { ReferralField } from '@/components/domain/referral-field'
import { LegalLink } from '@/components/auth/account-fields'
import { ShopFields, type ShopCategory } from '@/components/domain/shop-fields'
import { FormNote } from '@/components/forms/form-note'
import { useForm } from '@/components/forms/use-form'
import { Button } from '@/components/ui/button'
import { Checkbox, Input } from '@/components/ui/fields'
import type { ActionState } from '@/server/modules/shared/action-helpers'
import type { Area } from '@/server/modules/shop/types'
import { submitApplicationAction } from '@/server/modules/vendors-and-catalogue/actions'
import type { ShopDetails } from '@/server/modules/vendors-and-catalogue/shop-details'
import { ReportWarning } from '@/components/shop/report-warning'

/** For someone who already has an account: the shop, the number to call and the agreement. */
export function ApplicationForm({
  categories,
  areas,
  commission,
  person,
  start,
  code,
  invitedBy,
}: {
  categories: ShopCategory[]
  areas: Area[]
  /** For example "5%". */
  commission: string
  person: { fullName: string; phone: string }
  start?: Partial<ShopDetails>
  code?: string
  invitedBy?: string | null
}) {
  const { state, pending, form } = useForm<ActionState>(submitApplicationAction, {})
  const at = (f: string) => (state.field === f ? state.error : undefined)
  return (
    <form {...form} className="space-y-6" noValidate>
      <FormNote error={state.field ? undefined : state.error} />
      <ShopFields state={state} categories={categories} areas={areas} start={start} />
      <div className="space-y-5 border-t border-line pt-6">
        <Input
          label="Your name"
          name="fullName"
          autoComplete="name"
          maxLength={80}
          required
          defaultValue={person.fullName}
          error={at('fullName')}
        />
        <Input
          label="Phone number"
          name="phone"
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          required
          defaultValue={person.phone}
          hint="So Creed and your customers’ riders can reach you about an order."
          error={at('phone')}
        />
        <Checkbox
          name="accept"
          required
          error={at('accept')}
          label={
            <>
              I agree to the <LegalLink href="/legal/vendor-agreement">shop agreement</LegalLink>.
              Creed keeps {commission} of what I sell.
            </>
          }
        />
      </div>
      <ReferralField start={code} invitedBy={invitedBy} error={at('referral')} />
      <ReportWarning />
      <Button type="submit" size="lg" disabled={pending} className="w-full">
        {pending ? 'Opening your shop…' : 'Open my shop'}
      </Button>
    </form>
  )
}
