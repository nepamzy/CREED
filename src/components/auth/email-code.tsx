'use client'
import Link from '@/components/ui/link'
import { useState } from 'react'
import { FormNote } from '@/components/forms/form-note'
import { useForm } from '@/components/forms/use-form'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/fields'
import { OtpCode } from '@/components/ui/otp-code'
import {
  confirmEmailCodeAction,
  resendConfirmationAction,
  type FormState,
} from '@/server/modules/identity-and-access/actions'

/** Where people read their mail, so the code is one tap away. */
const INBOXES: [RegExp, string, string][] = [
  [/@(gmail|googlemail)\./, 'Open Gmail', 'https://mail.google.com/'],
  [/@(yahoo|ymail)\./, 'Open Yahoo Mail', 'https://mail.yahoo.com/'],
  [/@(outlook|hotmail|live)\./, 'Open Outlook', 'https://outlook.live.com/mail/'],
]

/** One tap to where this person reads their mail, when we know it. */
export function OpenInbox({ email }: { email: string }) {
  const inbox = INBOXES.find(([is]) => is.test(email))
  if (!inbox) return null
  return (
    <a
      href={inbox[2]}
      target="_blank"
      rel="noopener noreferrer"
      className="touch-target flex items-center justify-center rounded-[var(--radius-control)] font-bold text-brand-700 inset-ring-[1.5px] inset-ring-line-strong/60 hover:bg-surface"
    >
      {inbox[1]}
    </a>
  )
}

/** The second half of opening an account: the code from the email. The right code also signs the person in. */
export function EmailCode({
  email,
  note,
  next = '/',
}: {
  email: string
  note?: string
  next?: string
}) {
  const confirm = useForm<FormState>(confirmEmailCodeAction, {})
  const again = useForm<FormState>(resendConfirmationAction, {})
  const [code, setCode] = useState('')
  const ready = code.length >= 6
  return (
    <div className="space-y-5" data-testid="email-code">
      <div>
        <h1 className="text-2xl font-bold sm:text-3xl">Check your email</h1>
        <p className="mt-2 text-muted">
          {note ? `${note} ` : ''}Type the code we sent to{' '}
          <strong className="break-all text-ink">{email}</strong>.
        </p>
      </div>
      <form {...confirm.form} className="space-y-4" noValidate>
        <input type="hidden" name="email" value={email} />
        <input type="hidden" name="next" value={next} />
        <FormNote error={confirm.state.error} />
        <OtpCode
          name="code"
          label="Code from the email"
          value={code}
          onChange={setCode}
          length={6}
          max={8}
          status={confirm.pending ? 'checking' : confirm.state.error ? 'bad' : 'idle'}
          autoFocus
        />
        <Button type="submit" size="lg" disabled={confirm.pending || !ready} className="w-full">
          {confirm.pending ? 'Checking…' : 'Confirm and continue'}
        </Button>
      </form>
      <OpenInbox email={email} />
      <form {...again.form} className="space-y-3 border-t border-line pt-5">
        <input type="hidden" name="email" value={email} />
        <FormNote error={again.state.error} message={again.state.message} />
        <p className="text-muted">
          Nothing after a minute? Look in Spam or Promotions, then{' '}
          <button
            type="submit"
            disabled={again.pending}
            className="font-semibold text-brand-700 underline"
          >
            {again.pending ? 'sending…' : 'send a new code'}
          </button>
          .
        </p>
        <p className="text-muted">
          Wrong email?{' '}
          <Link className="font-semibold text-brand-700 underline" href="/signup">
            Start again
          </Link>
        </p>
      </form>
    </div>
  )
}

/** For a shop that opens its used invitation link before confirming: ask for the address, then show the code screen again. */
export function ResumeConfirmEmail({ hint }: { hint: string }) {
  const [email, setEmail] = useState('')
  const [go, setGo] = useState(false)
  if (go) return <EmailCode email={email.trim().toLowerCase()} next="/vendor" />
  return (
    <div className="space-y-4">
      <Input
        label="The email you signed up with"
        name="resumeEmail"
        type="email"
        autoComplete="email"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        hint={`We know that ${hint}.`}
      />
      <Button type="button" disabled={!email.includes('@')} onClick={() => setGo(true)}>
        Continue
      </Button>
    </div>
  )
}
