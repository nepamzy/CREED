import type { ReactNode } from 'react'
import { AppShell } from '@/components/shells/app-shell'
import { ADMIN_NAV } from '@/components/shells/nav-config'
import { navFor } from '@/components/shells/nav-for'
import { enforceRoutePolicy } from '@/server/modules/identity-and-access/guard'
import { signedInEmail } from '@/server/modules/identity-and-access/session'

export default async function Layout({ children }: { children: ReactNode }) {
  const me = await enforceRoutePolicy('/admin')
  return (
    <AppShell
      name="Creed administration"
      signedInAs={await signedInEmail()}
      items={navFor(ADMIN_NAV, me.roles)}
      moreHref="/admin/menu"
      theme="admin"
    >
      {children}
    </AppShell>
  )
}
