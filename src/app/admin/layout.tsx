import type { ReactNode } from 'react'
import { CodeAgain } from '@/components/forms/code-again'
import { AppShell } from '@/components/shells/app-shell'
import { ADMIN_NAV } from '@/components/shells/nav-config'
import { navFor } from '@/components/shells/nav-for'
import { enforceRoutePolicy, signedInEmail } from '@/server/modules/identity-and-access/guard'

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
      <CodeAgain />
    </AppShell>
  )
}
