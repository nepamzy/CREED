'use client'
import { ActionForm } from '@/components/forms/action-form'
import { Checkbox } from '@/components/ui/fields'
import { ackTermsAction } from '@/server/modules/riders/actions'

/** The rules every rider agrees to before the first delivery. */
export function TermsForm({ version, body }: { version: string; body: string }) {
  return (
    <ActionForm action={ackTermsAction} submitLabel="Agree and go on" pendingLabel="Saving…">
      <input type="hidden" name="version" value={version} />
      <p className="whitespace-pre-line">{body}</p>
      <Checkbox label="I have read the rules and I will keep to them." name="accept" required />
    </ActionForm>
  )
}
