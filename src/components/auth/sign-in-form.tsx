'use client'
import Link from '@/components/ui/link'
import { useState } from 'react'
import { FormNote } from '@/components/forms/form-note'
import { useForm } from '@/components/forms/use-form'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/fields'
import { OtpCode } from '@/components/ui/otp-code'
import { PasswordInput } from '@/components/ui/password-input'
import { signInAction, type FormState } from '@/server/modules/identity-and-access/actions'
import { EmailCode, OpenInbox } from './email-code'

/**
 * Email and password, and on a phone the account does not know a code from the email. The two boxes stay in the form while the code is
 * typed, so everything is sent together. `staff` is the administrators' own entrance: it only hides the way to a new account.
 */
export function SignInForm({
  next,
  staff = false,
  note,
}: {
  next: string
  staff?: boolean
  /** What happened before somebody was brought here. */
  note?: { message?: string; error?: string }
}) {
  const { state, pending, form } = useForm<FormState>(signInAction, {})
  const [code, setCode] = useState('')
  const [left, setLeft] = useState<FormState | null>(null)
  const asksCode = state.step === 'code' && left !== state
  // the password was right, but the address was never confirmed
  if (state.ok && state.email)
    return <EmailCode email={state.email} note={state.message} next={next} />
  return (
    <form {...form} className="space-y-5" noValidate>
      <h1 className="text-2xl font-bold sm:text-3xl">
        {asksCode ? 'Check your email' : staff ? 'Administrator sign-in' : 'Sign in'}
      </h1>
      {staff && !asksCode && (
        <p className="text-muted">You will be asked for your authenticator code next.</p>
      )}
      {!state.step && !state.error && <FormNote message={note?.message} error={note?.error} />}
      <FormNote error={left === state && state.step ? undefined : state.error} />
      <input type="hidden" name="next" value={next} />
      <div hidden={asksCode} className="space-y-5">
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
      </div>
      {asksCode ? (
        <>
          <input type="hidden" name="step" value="code" />
          {state.message && <p className="text-muted">{state.message}</p>}
          <OtpCode
            name="code"
            label="Code from the email"
            value={code}
            onChange={setCode}
            length={6}
            status={pending ? 'checking' : state.error ? 'bad' : 'idle'}
            autoFocus
          />
          <Button type="submit" size="lg" disabled={pending || code.length < 6} className="w-full">
            {pending ? 'Checking…' : 'Sign in'}
          </Button>
          {state.email && <OpenInbox email={state.email} />}
          <p className="border-t border-line pt-5 text-muted">
            Nothing there? Look in Spam, then{' '}
            <button
              type="submit"
              name="again"
              value="1"
              disabled={pending}
              className="font-semibold text-brand-700 underline"
            >
              send a new code
            </button>{' '}
            or{' '}
            <button
              type="button"
              onClick={() => {
                setCode('')
                setLeft(state)
              }}
              className="font-semibold text-brand-700 underline"
            >
              change email or password
            </button>
            .
          </p>
        </>
      ) : (
        <>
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
        </>
      )}
    </form>
  )
}
