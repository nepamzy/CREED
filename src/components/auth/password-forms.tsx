'use client'
import Link from '@/components/ui/link'
import { useState } from 'react'
import { FormNote } from '@/components/forms/form-note'
import { useForm } from '@/components/forms/use-form'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/fields'
import { OtpCode } from '@/components/ui/otp-code'
import { PasswordInput } from '@/components/ui/password-input'
import {
  choosePasswordAction,
  requestPasswordResetAction,
  resetPasswordAction,
  type FormState,
} from '@/server/modules/identity-and-access/actions'
import { OpenInbox } from './email-code'

const RULES = 'At least 8 characters, with a letter and a number.'
const TITLE = 'text-2xl font-bold sm:text-3xl'

/** Asks for the address, sends the email, and then asks for the code in it. */
export function ForgotPasswordForm() {
  const { state, pending, form } = useForm<FormState>(requestPasswordResetAction, {})
  if (state.ok && state.email) return <ResetPasswordForm email={state.email} sent />
  return (
    <form {...form} className="space-y-5" noValidate>
      <h1 className={TITLE}>Forgot your password?</h1>
      <p className="text-muted">We will send you an email that lets you choose a new one.</p>
      <FormNote error={state.error} />
      <Input
        label="Email"
        name="email"
        type="email"
        inputMode="email"
        autoComplete="email"
        required
        hint="The one you opened your account with."
      />
      <Button type="submit" size="lg" disabled={pending} className="w-full">
        {pending ? 'Sending…' : 'Send me the email'}
      </Button>
      <p className="text-center">
        <Link className="font-semibold text-brand-700 underline" href="/login">
          Back to sign in
        </Link>
      </p>
    </form>
  )
}

/** The code from the email and a new password. `sent`: the person has just asked for the email. */
export function ResetPasswordForm({
  email = '',
  sent = false,
}: {
  email?: string
  sent?: boolean
}) {
  const { state, pending, form } = useForm<FormState>(resetPasswordAction, {})
  const [code, setCode] = useState('')
  const at = (f: string) => (state.field === f ? state.error : undefined)
  return (
    <form {...form} className="space-y-5" noValidate>
      <h1 className={TITLE}>{sent ? 'Check your email' : 'Choose a new password'}</h1>
      <p className="text-muted">
        {sent
          ? 'If that address has an account, an email is on its way. Tap the button in it, or type its code here.'
          : 'Type the code from our email and your new password, and you are signed in.'}
      </p>
      <FormNote error={state.field === 'password' || state.field === 'email' ? '' : state.error} />
      <Input
        label="Email"
        name="email"
        type="email"
        inputMode="email"
        autoComplete="email"
        required
        defaultValue={email}
        error={at('email')}
      />
      {sent && <OpenInbox email={email} />}
      <OtpCode
        name="code"
        label="Code from the email"
        value={code}
        onChange={setCode}
        length={8}
        status={pending ? 'checking' : state.error && state.field !== 'password' ? 'bad' : 'idle'}
      />
      <PasswordInput
        label="New password"
        name="password"
        autoComplete="new-password"
        required
        hint={RULES}
        error={at('password')}
      />
      <Button type="submit" size="lg" disabled={pending} className="w-full">
        {pending ? 'Saving…' : 'Save and sign in'}
      </Button>
      <p className="text-center text-muted">
        No code?{' '}
        <Link className="font-semibold text-brand-700 underline" href="/forgot-password">
          Send a new one
        </Link>
      </p>
    </form>
  )
}

/** For somebody who tapped the button in the email: only the new password is asked. */
export function ChoosePasswordForm({ email, opened }: { email: string; opened: boolean }) {
  const { state, pending, form } = useForm<FormState>(choosePasswordAction, {})
  return (
    <form {...form} className="space-y-5" noValidate>
      <h1 className={TITLE}>{opened ? 'Your email is confirmed' : 'Choose a new password'}</h1>
      <p className="text-muted">
        {opened
          ? 'You opened the account in another browser. For your safety, choose the password here once more. It is for '
          : 'It is for '}
        <strong className="break-all text-ink">{email}</strong>.
      </p>
      <FormNote error={state.field === 'password' ? '' : state.error} />
      <input type="hidden" name="username" autoComplete="username" value={email} />
      <PasswordInput
        label={opened ? 'Password' : 'New password'}
        name="password"
        autoComplete="new-password"
        required
        hint={RULES}
        error={state.field === 'password' ? state.error : undefined}
      />
      <Button type="submit" size="lg" disabled={pending} className="w-full">
        {pending ? 'Saving…' : 'Save and sign in'}
      </Button>
    </form>
  )
}
