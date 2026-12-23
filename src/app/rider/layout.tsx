import { redirect } from 'next/navigation'
import type { ReactNode } from 'react'
import { AppShell } from '@/components/shells/app-shell'
import { RIDER_NAV } from '@/components/shells/nav-config'
import { enforceRoutePolicy } from '@/server/modules/identity-and-access/guard'
import { signedInEmail } from '@/server/modules/identity-and-access/session'
import { waitsAsRider } from '@/server/modules/riders/queries'

export default async function Layout({ children }: { children: ReactNode }) {
  // someone whose application Creed is still checking finds out how it stands, not a closed door
  if (await waitsAsRider()) redirect('/rider-apply')
  await enforceRoutePolicy('/rider')
  return (
    <AppShell name="Deliveries" signedInAs={await signedInEmail()} items={RIDER_NAV} theme="rider">
      {children}
    </AppShell>
  )
}
