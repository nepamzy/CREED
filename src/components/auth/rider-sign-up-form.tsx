'use client'
import Link from '@/components/ui/link'
import { useState } from 'react'
import { RiderFields } from '@/components/domain/rider-fields'
import { FormNote } from '@/components/forms/form-note'
import { useForm } from '@/components/forms/use-form'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/fields'
import { signUpRiderAction, type FormState } from '@/server/modules/identity-and-access/actions'
import type { Area } from '@/server/modules/shop/types'
import { AccountFields, AgeAndTerms, LegalLink } from './account-fields'
import { EmailCode } from './email-code'

/** The rider's door: the vehicle, the area and the person. */
export function RiderSignUpForm({ areas }: { areas: Area[] }) {
  const { state, pending, form } = useForm<FormState>(signUpRiderAction, {})
  const [shop, setShop] = useState(false)
  if (state.ok && state.email) return <EmailCode email={state.email} next="/rider" />
  return (
    <form {...form} className="space-y-6" noValidate>
      <FormNote error={state.field ? undefined : state.error} />
      <RiderFields state={state} areas={areas} />
      {shop ? (
        <Input
          label="The shop’s code"
          name="shopCode"
          inputMode="numeric"
          autoComplete="off"
          maxLength={8}
          autoFocus
          hint="Six numbers. Ask the shop to make one for you: it lasts ten minutes."
          error={state.field === 'shopCode' ? state.error : undefined}
        />
      ) : (
        <button
          type="button"
          onClick={() => setShop(true)}
          className="touch-target font-semibold text-brand-700 underline"
        >
          I ride for one shop and have its code
        </button>
      )}
      <div className="space-y-5 border-t border-line pt-6">
        <AccountFields state={state} phoneHint="Customers and shops call you on this number." />
        <AgeAndTerms state={state}>
          the <LegalLink href="/legal/rider-agreement">rider agreement</LegalLink>
        </AgeAndTerms>
        <Button type="submit" size="lg" disabled={pending} className="w-full">
          {pending ? 'Sending…' : 'Send my application'}
        </Button>
      </div>
      <p className="text-muted">
        Already have an account?{' '}
        <Link className="font-semibold text-brand-700 underline" href="/login?next=%2Frider-apply">
          Sign in to apply
        </Link>
      </p>
    </form>
  )
}
