import type { ReactNode } from 'react'
import { loadPrincipal } from '@/server/modules/identity-and-access/guard'
import { experienceOf } from '@/server/modules/identity-and-access/policy'
import { pushConfig } from '@/server/modules/engagement/push'
import { AppOffer, type OfferTo } from './app-offer'
import { StoreFooter } from './store-footer'
import { StoreHeader } from './store-header'
import { StoreTabs, type StoreTab } from './store-tabs'
import { BackBar } from './back-bar'

const HOME: StoreTab = { href: '/', label: 'Home', icon: 'home' }
const BROWSE: StoreTab = {
  href: '/products',
  label: 'Browse',
  icon: 'grid',
  also: ['/deals', '/vendors'],
}
const TABS: Record<'visitor' | 'customer' | 'vendor' | 'rider' | 'admin', StoreTab[]> = {
  visitor: [
    HOME,
    BROWSE,
    { href: '/vendors', label: 'Shops', icon: 'store' },
    { href: '/login', label: 'Sign in', icon: 'user', also: ['/join', '/signup'] },
  ],
  customer: [
    HOME,
    BROWSE,
    { href: '/orders', label: 'Orders', icon: 'package' },
    { href: '/account/wishlist', label: 'Saved', icon: 'heart' },
    { href: '/account', label: 'Account', icon: 'user', also: ['/notifications', '/cases'] },
  ],
  vendor: [
    HOME,
    BROWSE,
    { href: '/vendor', label: 'My shop', icon: 'store' },
    { href: '/account', label: 'Account', icon: 'user' },
  ],
  rider: [
    HOME,
    BROWSE,
    { href: '/rider', label: 'Deliveries', icon: 'bike' },
    { href: '/account', label: 'Account', icon: 'user' },
  ],
  admin: [
    HOME,
    BROWSE,
    { href: '/admin', label: 'Admin', icon: 'sliders' },
    { href: '/account', label: 'Account', icon: 'user' },
  ],
}

const OFFER: Record<ReturnType<typeof experienceOf>, OfferTo> = {
  customer: 'customer',
  vendor: 'shop',
  rider: 'rider',
  admin: 'admin',
}

/** The shop front's frame, for visitors and for everything a customer does. Pages bring their own width and side space. */
export async function StoreShell({ children }: { children: ReactNode }) {
  const who = await loadPrincipal()
  const role = who.authenticated ? experienceOf(who) : 'visitor'
  return (
    <div className="flex min-h-dvh flex-col">
      <StoreHeader />
      <main id="main" className="w-full flex-1">
        <BackBar className="mx-auto w-full max-w-6xl px-4 pt-3" />
        {children}
      </main>
      <StoreFooter />
      <StoreTabs tabs={TABS[role]} />
      <AppOffer
        publicKey={pushConfig()?.publicKey ?? null}
        to={role === 'visitor' ? role : OFFER[role]}
      />
    </div>
  )
}

/** The usual width and side space of a page inside the shop front. */
export function Wrap({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={`mx-auto w-full max-w-6xl px-4 ${className}`}>{children}</div>
}
