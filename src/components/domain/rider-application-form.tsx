'use client'
import { LegalLink } from '@/components/auth/account-fields'
import { RiderFields } from '@/components/domain/rider-fields'
import { FormNote } from '@/components/forms/form-note'
import { useForm } from '@/components/forms/use-form'
import { Button } from '@/components/ui/button'
import { Checkbox, Input } from '@/components/ui/fields'
import { submitRiderApplicationAction } from '@/server/modules/riders/actions'
import type { ActionState } from '@/server/modules/shared/action-helpers'
import type { Area } from '@/server/modules/shop/types'

/** For someone who already has an account and wants to deliver for every shop on Creed. */
export function RiderApplicationForm({
  areas,
  person,
}: {
  areas: Area[]
  person: { fullName: string; phone: string }
}) {
  const { state, pending, form } = useForm<ActionState>(submitRiderApplicationAction, {})
  const at = (f: string) => (state.field === f ? state.error : undefined)
  return (
    <form {...form} className="space-y-6" noValidate>
      <FormNote error={state.field ? undefined : state.error} />
      <RiderFields state={state} areas={areas} />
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
          hint="Customers and shops call you on this number."
          error={at('phone')}
        />
        <Checkbox
          name="accept"
          required
          error={at('accept')}
          label={
            <>
              I am 18 or older and I agree to the{' '}
              <LegalLink href="/legal/rider-agreement">rider agreement</LegalLink>.
            </>
          }
        />
      </div>
      <Button type="submit" size="lg" disabled={pending} className="w-full">
        {pending ? 'Sending…' : 'Send my application'}
      </Button>
    </form>
  )
}
