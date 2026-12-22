import type { ReactNode } from 'react'
import { AppShell } from '@/components/shells/app-shell'
import { RIDER_NAV } from '@/components/shells/nav-config'
import { enforceRoutePolicy } from '@/server/modules/identity-and-access/guard'
import { signedInEmail } from '@/server/modules/identity-and-access/session'

export default async function Layout({ children }: { children: ReactNode }) {
  await enforceRoutePolicy('/rider')
  return (
    <AppShell name="Deliveries" signedInAs={await signedInEmail()} items={RIDER_NAV} theme="rider">
      {children}
    </AppShell>
  )
}
