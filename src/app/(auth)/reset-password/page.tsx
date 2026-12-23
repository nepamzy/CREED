import type { Metadata } from 'next'
import { ChoosePasswordForm, ResetPasswordForm } from '@/components/auth/password-forms'
import { proofHere } from '@/server/modules/identity-and-access/proof'

export const metadata: Metadata = { title: 'Choose a new password', robots: { index: false } }
export default async function ResetPasswordPage() {
  const proof = await proofHere()
  return proof ? (
    <ChoosePasswordForm email={proof.email} opened={proof.kind === 'confirm'} />
  ) : (
    <ResetPasswordForm />
  )
}
