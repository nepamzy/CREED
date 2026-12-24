import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { SignInForm } from '@/components/auth/sign-in-form'
import { loadPrincipal } from '@/server/modules/identity-and-access/guard'
import { experienceOf, homeFor, safeNextPath } from '@/server/modules/identity-and-access/policy'

export const metadata: Metadata = { title: 'Sign in', robots: { index: false } }

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; error?: string; reset?: string; confirmed?: string }>
}) {
  const sp = await searchParams
  const next = safeNextPath(sp.next)
  const who = await loadPrincipal()
  if (who.authenticated && (who.aal === 'aal2' || !who.hasVerifiedFactor))
    redirect(next === '/' ? homeFor(experienceOf(who)) : next)
  return (
    <SignInForm
      next={next}
      note={{
        message: sp.reset
          ? 'Your password was changed. Sign in with the new one.'
          : sp.confirmed
            ? 'Now sign in with the password you chose.'
            : undefined,
        error: sp.error
          ? 'That link has been used or has run out. Sign in, and we will send you a new code if you need one.'
          : undefined,
      }}
    />
  )
}
