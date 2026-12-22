'use client'
import { ActionForm } from '@/components/forms/action-form'
import { Input } from '@/components/ui/fields'
import { updateProfileAction } from '@/server/modules/customer/actions'

export function ProfileForm({ displayName }: { displayName: string }) {
  return (
    <ActionForm action={updateProfileAction} submitLabel="Save name" pendingLabel="Saving…">
      <Input
        label="What should we call you?"
        name="displayName"
        defaultValue={displayName}
        maxLength={80}
        autoComplete="name"
        required
      />
    </ActionForm>
  )
}
