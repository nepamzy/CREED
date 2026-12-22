'use client'
import Link from 'next/link'
import { useState } from 'react'
import { FormNote } from '@/components/forms/form-note'
import { useForm } from '@/components/forms/use-form'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/fields'
import { OtpCode } from '@/components/ui/otp-code'
import { PasswordInput } from '@/components/ui/password-input'
import {
  requestPasswordResetAction,
  resetPasswordAction,
  type FormState,
} from '@/server/modules/identity-and-access/actions'

export function ForgotPasswordForm() {
  const { state, pending, form } = useForm<FormState>(requestPasswordResetAction, {})
  return (
    <form {...form} className="space-y-5" noValidate>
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
        {pending ? 'Sending…' : 'Send me a code'}
      </Button>
      <p className="text-center">
        <Link className="font-semibold text-brand-700 underline" href="/login">
          Back to sign in
        </Link>
      </p>
    </form>
  )
}

export function ResetPasswordForm({ email }: { email: string }) {
  const { state, pending, form } = useForm<FormState>(resetPasswordAction, {})
  const [code, setCode] = useState('')
  const at = (f: string) => (state.field === f ? state.error : undefined)
  return (
    <form {...form} className="space-y-5" noValidate>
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
      <OtpCode
        name="code"
        label="Code from the email"
        value={code}
        onChange={setCode}
        length={6}
        status={pending ? 'checking' : state.error && state.field !== 'password' ? 'bad' : 'idle'}
      />
      <PasswordInput
        label="New password"
        name="password"
        autoComplete="new-password"
        required
        hint="At least 8 characters, with a letter and a number."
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
