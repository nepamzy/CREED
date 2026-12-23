'use client'
import { ActionForm } from '@/components/forms/action-form'
import { Input, Textarea } from '@/components/ui/fields'
import { submitContactAction } from '@/server/modules/engagement/actions'

/** What is known about a signed-in person is filled in already. */
export function ContactForm({
  name,
  email,
  subject,
}: {
  name?: string
  email?: string
  subject?: string
}) {
  return (
    <ActionForm
      action={submitContactAction}
      submitLabel="Send message"
      pendingLabel="Sending…"
      size="lg"
    >
      <Input
        label="Your name"
        name="name"
        autoComplete="name"
        required
        maxLength={80}
        defaultValue={name}
      />
      <Input
        label="Email"
        name="email"
        type="email"
        autoComplete="email"
        required
        maxLength={254}
        hint="We answer to this address."
        defaultValue={email}
      />
      <Input
        label="What is it about?"
        name="subject"
        required
        maxLength={100}
        defaultValue={subject}
      />
      <Textarea
        label="Your message"
        name="message"
        required
        minLength={10}
        maxLength={2000}
        rows={6}
      />
      {/* honeypot: hidden from people and screen readers; bots fill it */}
      <div aria-hidden="true" className="hidden">
        <label>
          Website
          <input name="website" tabIndex={-1} autoComplete="off" />
        </label>
      </div>
    </ActionForm>
  )
}
