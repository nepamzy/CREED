import type { Metadata } from 'next'
import { ResetPasswordForm } from '@/components/auth/password-forms'

export const metadata: Metadata = { title: 'Choose a new password', robots: { index: false } }
export default async function ResetPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ email?: string }>
}) {
  const email = ((await searchParams).email ?? '').slice(0, 254)
  return (
    <>
      <h1 className="text-2xl font-bold sm:text-3xl">Choose a new password</h1>
      <p className="mb-6 mt-2 text-muted">
        If that email has an account, a 6-digit code is on its way. Type it here with your new
        password and you are signed in.
      </p>
      <ResetPasswordForm email={email} />
    </>
  )
}
