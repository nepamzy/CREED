import type { Metadata } from 'next'
import { NavMenu } from '@/components/shells/nav-menu'
import { ADMIN_NAV } from '@/components/shells/nav-config'
import { navFor } from '@/components/shells/nav-for'
import { enforceRoutePolicy } from '@/server/modules/identity-and-access/guard'

export const metadata: Metadata = { title: 'All sections' }

export default async function AdminMenu() {
  const me = await enforceRoutePolicy('/admin')
  return <NavMenu title="All sections" items={navFor(ADMIN_NAV, me.roles)} />
}
