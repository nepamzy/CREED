import Link from 'next/link'
import type { ReactNode } from 'react'
import { Checkbox, Input } from '@/components/ui/fields'
import { PasswordInput } from '@/components/ui/password-input'
import type { FormState } from '@/server/modules/identity-and-access/actions'

export const LegalLink = ({ href, children }: { href: string; children: ReactNode }) => (
  <Link href={href} target="_blank" className="font-semibold text-brand-700 underline">
    {children}
  </Link>
)

/** The boxes every new account has: a name, a phone number, an email and a password. */
export function AccountFields({ state, phoneHint }: { state: FormState; phoneHint: string }) {
  const at = (field: string) => (state.field === field ? state.error : undefined)
  return (
    <>
      <Input
        label="Your name"
        name="fullName"
        autoComplete="name"
        autoCapitalize="words"
        maxLength={80}
        required
        error={at('fullName')}
      />
      <Input
        label="Phone number"
        name="phone"
        type="tel"
        inputMode="tel"
        autoComplete="tel"
        placeholder="0803 123 4567"
        required
        hint={phoneHint}
        error={at('phone')}
      />
      <Input
        label="Email"
        name="email"
        type="email"
        inputMode="email"
        autoComplete="email"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        required
        hint="We send a code here to check it is yours."
        error={at('email')}
      />
      <PasswordInput
        name="password"
        autoComplete="new-password"
        required
        hint="At least 8 characters, with a letter and a number."
        error={at('password')}
      />
    </>
  )
}

/** The one box to tick. What else the person agrees to at this door goes in `children`. */
export function AgeAndTerms({ state, children }: { state: FormState; children?: ReactNode }) {
  return (
    <Checkbox
      name="adult"
      required
      error={state.field === 'adult' ? state.error : undefined}
      label={
        <>
          I am 18 or older and I agree to the <LegalLink href="/terms">terms</LegalLink>
          {children ? ', ' : ' and '}
          the <LegalLink href="/privacy">privacy notice</LegalLink>
          {children ? <> and {children}</> : null}.
        </>
      }
    />
  )
}
