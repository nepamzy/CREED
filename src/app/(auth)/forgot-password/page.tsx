import type { Metadata } from 'next'
import { ForgotPasswordForm } from '@/components/auth/password-forms'

export const metadata: Metadata = { title: 'Forgot password', robots: { index: false } }
export default function ForgotPasswordPage() {
  return (
    <>
      <h1 className="text-2xl font-bold sm:text-3xl">Forgot your password?</h1>
      <p className="mb-6 mt-2 text-muted">We will email you a code to choose a new one.</p>
      <ForgotPasswordForm />
    </>
  )
}
