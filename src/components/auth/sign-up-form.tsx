'use client'
import Link from '@/components/ui/link'
import { useState } from 'react'
import { FormNote } from '@/components/forms/form-note'
import { useForm } from '@/components/forms/use-form'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/fields'
import { signUpAction, type FormState } from '@/server/modules/identity-and-access/actions'
import { AccountFields, AgeAndTerms } from './account-fields'
import { EmailCode } from './email-code'

/** The customer's door. `friend` is the code from an invitation link, already checked. */
export function SignUpForm({
  next,
  friend,
  referrals,
}: {
  next: string
  friend?: string
  /** Friends' codes are switched on, so there is a box for one. */
  referrals: boolean
}) {
  const { state, pending, form } = useForm<FormState>(signUpAction, {})
  const [typing, setTyping] = useState(false)
  // somebody who came to pay is asked for the address at the checkout; everybody else is asked for home now
  const then = /^\/(cart|checkout)/.test(next)
    ? next
    : `/account/welcome?next=${encodeURIComponent(next)}`
  if (state.ok && state.email) return <EmailCode email={state.email} next={then} />
  return (
    <form {...form} className="space-y-5" noValidate>
      <FormNote error={state.field ? undefined : state.error} />
      <input type="hidden" name="next" value={next} />
      <AccountFields state={state} phoneHint="So the rider can call you when they are close." />
      {friend ? (
        <input type="hidden" name="ref" value={friend} />
      ) : referrals ? (
        typing ? (
          <Input
            label="Friend’s code"
            name="ref"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            maxLength={16}
            autoFocus
            error={state.field === 'ref' ? state.error : undefined}
          />
        ) : (
          <button
            type="button"
            onClick={() => setTyping(true)}
            className="touch-target font-semibold text-brand-700 underline"
          >
            I have a friend’s code
          </button>
        )
      ) : null}
      <AgeAndTerms state={state} />
      <Button type="submit" size="lg" disabled={pending} className="w-full">
        {pending ? 'Opening your account…' : 'Open my account'}
      </Button>
      <p className="text-center text-muted">
        Already have one?{' '}
        <Link
          className="font-semibold text-brand-700 underline"
          href={next === '/' ? '/login' : `/login?next=${encodeURIComponent(next)}`}
        >
          Sign in
        </Link>
      </p>
    </form>
  )
}
