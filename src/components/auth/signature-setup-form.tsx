'use client'
import { ActionForm } from '@/components/forms/action-form'
import { SignaturePad } from '@/components/domain/signature-pad'
import { saveMySignatureAction } from '@/server/modules/identity-and-access/signature-actions'

export function SignatureSetupForm({ next }: { next: string }) {
  return (
    <ActionForm
      action={saveMySignatureAction}
      submitLabel="Save my signature"
      pendingLabel="Saving"
      size="lg"
    >
      <input type="hidden" name="next" value={next} />
      <SignaturePad label="Your signature" hint="Sign here with your finger." />
    </ActionForm>
  )
}
