import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { SignInForm } from '@/components/auth/sign-in-form'
import { loadPrincipal } from '@/server/modules/identity-and-access/guard'
import { safeNextPath } from '@/server/modules/identity-and-access/policy'

// Not linked from any page. Hiding the door is not the protection: the admin area is protected on the server (role, second step,
// database checks) whoever finds this address.
export const metadata: Metadata = {
  title: 'Administrator sign-in',
  robots: { index: false, follow: false },
}

export default async function StaffLoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>
}) {
  const next = safeNextPath((await searchParams).next)
  const who = await loadPrincipal()
  if (who.authenticated && who.aal === 'aal2') redirect(next === '/' ? '/admin' : next)
  return (
    <>
      <h1 className="text-2xl font-bold sm:text-3xl">Administrator sign-in</h1>
      <p className="mb-6 mt-2 text-muted">You will be asked for your authenticator code next.</p>
      <SignInForm next={next} staff />
    </>
  )
}
