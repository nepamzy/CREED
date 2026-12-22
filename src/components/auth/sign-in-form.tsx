'use client'
import Link from 'next/link'
import { FormNote } from '@/components/forms/form-note'
import { useForm } from '@/components/forms/use-form'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/fields'
import { PasswordInput } from '@/components/ui/password-input'
import { signInAction, type FormState } from '@/server/modules/identity-and-access/actions'
import { EmailCode } from './email-code'

/** `staff` is the administrators' own entrance: it only hides the way to a new account. */
export function SignInForm({ next, staff = false }: { next: string; staff?: boolean }) {
  const { state, pending, form } = useForm<FormState>(signInAction, {})
  // the password was right, but the address was never confirmed
  if (state.ok && state.email)
    return <EmailCode email={state.email} note={state.message} next={next} />
  return (
    <form {...form} className="space-y-5" noValidate>
      <FormNote error={state.error} />
      <input type="hidden" name="next" value={next} />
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
      />
      <PasswordInput name="password" autoComplete="current-password" required />
      <Button type="submit" size="lg" disabled={pending} className="w-full">
        {pending ? 'Signing in…' : 'Sign in'}
      </Button>
      <p className="text-center">
        <Link className="font-semibold text-brand-700 underline" href="/forgot-password">
          Forgot your password?
        </Link>
      </p>
      {!staff && (
        <p className="border-t border-line pt-5 text-center text-muted">
          New here?{' '}
          <Link
            className="font-semibold text-brand-700 underline"
            href={next === '/' ? '/signup' : `/signup?next=${encodeURIComponent(next)}`}
          >
            Open an account
          </Link>
        </p>
      )}
    </form>
  )
}
