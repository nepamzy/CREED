import type { Metadata } from 'next'
import { Devices } from '@/components/account/devices'
import { EnrollFlow, FactorList, type FactorRow } from '@/components/auth/mfa'
import { CodeAgain } from '@/components/forms/code-again'
import { ButtonLink } from '@/components/ui/button'
import { Card, PageHeader } from '@/components/ui/card'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { loadPrincipal } from '@/server/modules/identity-and-access/guard'
import { myDevices } from '@/server/modules/identity-and-access/my-devices'
import { isPrivilegedRole } from '@/server/modules/identity-and-access/policy'

export const metadata: Metadata = { title: 'Password and security' }

export default async function SecurityPage() {
  const who = await loadPrincipal()
  const [{ data }, devices] = await Promise.all([
    createSupabaseServerClient().then((sb) => sb.auth.mfa.listFactors()),
    myDevices(),
  ])
  const factors: FactorRow[] = (data?.totp ?? []).map((f) => ({
    id: f.id,
    name: f.friendly_name ?? 'Authenticator',
    status: f.status,
    createdAt: f.created_at,
  }))
  const on = factors.some((f) => f.status === 'verified')
  const privileged = who.roles.some(isPrivilegedRole)
  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader
        title="Password and security"
        breadcrumbs={[{ label: 'Account', href: '/account' }, { label: 'Security' }]}
      />
      <div className="space-y-5">
        <Card>
          <h2 className="text-lg font-bold">Password</h2>
          <p className="mb-4 mt-1 text-muted">
            We send you an email with a link and a code. Then you choose a new password, and every
            other phone is signed out.
          </p>
          <ButtonLink href="/forgot-password" variant="secondary">
            Change my password
          </ButtonLink>
        </Card>
        <Devices rows={devices} />
        {on ? (
          <>
            <Card>
              <h2 className="mb-3 text-lg font-bold">Your authenticator apps</h2>
              <FactorList factors={factors} canRemoveLast={!privileged} />
              {!privileged && (
                <p className="mt-2 text-sm text-muted">
                  When you remove the last one, only your password is asked again.
                </p>
              )}
            </Card>
            <Card>
              <h2 className="text-lg font-bold">Add a second phone</h2>
              <p className="mb-4 mt-1 text-muted">
                If you lose the first phone, this one lets you in. We cannot open an account when
                every phone is lost.
              </p>
              <EnrollFlow kind="backup" next="/account/security" />
            </Card>
          </>
        ) : (
          <Card>
            <h2 className="text-lg font-bold">Add a second lock</h2>
            <p className="mb-4 mt-1 text-muted">
              After your password you type six numbers from an app on your phone, for example Google
              Authenticator. You do not need this to use Creed. If you switch it on, add a second
              phone too: we cannot open your account if you lose the only one.
            </p>
            <EnrollFlow kind="primary" next="/account/security" />
          </Card>
        )}
      </div>
      {/* staff have it on every page of theirs already */}
      {on && !privileged && <CodeAgain />}
    </div>
  )
}
