import type { ReactNode } from 'react'
import { enforceRoutePolicy, signedInEmail } from '@/server/modules/identity-and-access/guard'
import { experienceOf, mayShop } from '@/server/modules/identity-and-access/policy'
import { getMyVendor } from '@/server/modules/vendors-and-catalogue/vendor-queries'
import { AppShell } from './app-shell'
import { ADMIN_NAV, RIDER_NAV, VENDOR_NAV } from './nav-config'
import { navFor } from './nav-for'
import { StoreShell, Wrap } from './store-shell'

/**
 * Layout for the pages everybody with an account may open (account, notifications, reports). The frame follows the person: a shop,
 * a rider and an administrator keep their own workplace around it, a customer stays in the shop front.
 */
export async function CustomerLayout({
  prefix,
  children,
}: {
  prefix: string
  children: ReactNode
}) {
  const me = await enforceRoutePolicy(prefix)
  const experience = experienceOf(me)
  // a shop that is buying is in the shop front, like anybody who buys
  const buying = ['/orders', '/checkout', '/confirm'].includes(prefix) && mayShop(me)
  if (experience === 'customer' || (experience === 'vendor' && buying))
    return (
      <StoreShell>
        <Wrap className="py-5 lg:py-8">{children}</Wrap>
      </StoreShell>
    )
  const [email, vendor] = await Promise.all([
    signedInEmail(),
    experience === 'vendor' ? getMyVendor() : null,
  ])
  if (experience === 'admin')
    return (
      <AppShell
        name="Creed administration"
        signedInAs={email}
        items={navFor(ADMIN_NAV, me.roles)}
        moreHref="/admin/menu"
        theme="admin"
      >
        {children}
      </AppShell>
    )
  if (experience === 'vendor')
    return (
      <AppShell
        name={vendor?.name ?? 'My shop'}
        signedInAs={email}
        items={VENDOR_NAV}
        moreHref="/vendor/menu"
        theme="vendor"
      >
        {children}
      </AppShell>
    )
  return (
    <AppShell name="Deliveries" signedInAs={email} items={RIDER_NAV} theme="rider">
      {children}
    </AppShell>
  )
}
