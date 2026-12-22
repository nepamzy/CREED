import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { SignInForm } from '@/components/auth/sign-in-form'
import { FormNote } from '@/components/forms/form-note'
import { loadPrincipal } from '@/server/modules/identity-and-access/guard'
import { experienceOf, homeFor, safeNextPath } from '@/server/modules/identity-and-access/policy'

export const metadata: Metadata = { title: 'Sign in', robots: { index: false } }

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; confirmed?: string; error?: string; reset?: string }>
}) {
  const sp = await searchParams
  const next = safeNextPath(sp.next)
  const who = await loadPrincipal()
  if (who.authenticated && (who.aal === 'aal2' || !who.hasVerifiedFactor))
    redirect(next === '/' ? homeFor(experienceOf(who)) : next)
  return (
    <>
      <h1 className="mb-6 text-2xl font-bold sm:text-3xl">Sign in</h1>
      {(sp.confirmed || sp.reset || sp.error) && (
        <div className="mb-5">
          <FormNote
            message={
              sp.confirmed
                ? 'Your email is confirmed. You can sign in now.'
                : sp.reset
                  ? 'Your password was changed. Sign in with the new one.'
                  : undefined
            }
            error={
              sp.error
                ? 'That link has been used or has run out. Sign in, and we will send you a new code if you need one.'
                : undefined
            }
          />
        </div>
      )}
      <SignInForm next={next} />
    </>
  )
}
