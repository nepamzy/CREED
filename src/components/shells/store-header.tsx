import Link from 'next/link'
import { Suspense } from 'react'
import { AreaPicker } from '@/components/shop/area-picker'
import { CartLink } from '@/components/shop/cart-link'
import { ButtonLink } from '@/components/ui/button'
import { Icon, type IconName } from '@/components/ui/icons'
import { cartCount } from '@/server/modules/cart-and-checkout/queries'
import { unreadCount } from '@/server/modules/engagement/queries'
import { signOutAction } from '@/server/modules/identity-and-access/actions'
import { loadPrincipal } from '@/server/modules/identity-and-access/guard'
import { experienceOf } from '@/server/modules/identity-and-access/policy'
import { currentArea } from '@/server/modules/location/areas'
import { listAreas, listCategories } from '@/server/modules/shop/queries'
import { HeaderSearch } from './header-search'
import { Menu } from './menu'
import { StaffTapLogo } from './staff-tap-logo'

type Row = [href: string, label: string, icon: IconName]
const CUSTOMER_MENU: Row[] = [
  ['/account', 'My account', 'user'],
  ['/orders', 'My orders', 'package'],
  ['/account/wishlist', 'Saved items', 'heart'],
  ['/account/rewards', 'Credit and invites', 'gift'],
  ['/account/addresses', 'My addresses', 'pin'],
]
const WORK: Record<'vendor' | 'rider' | 'admin', Row> = {
  vendor: ['/vendor', 'My shop', 'store'],
  rider: ['/rider', 'My deliveries', 'bike'],
  admin: ['/admin', 'Admin', 'sliders'],
}

/**
 * The shop front's header. On a phone the first line (name, area, bag) stays at the top and the search scrolls away with the page;
 * on a computer everything is on one line, with the categories below it.
 */
export async function StoreHeader() {
  const who = await loadPrincipal()
  const [areas, area, count, unread, categories] = await Promise.all([
    listAreas(),
    currentArea(),
    cartCount(),
    who.authenticated ? unreadCount() : 0,
    listCategories(),
  ])
  const experience = experienceOf(who)
  const work = who.authenticated && experience !== 'customer' ? WORK[experience] : null
  const shops = !work || experience === 'admin'
  const choices = areas.map(({ id, name, zone, lat, lng }) => ({ id, name, zone, lat, lng }))
  const here = area && choices.find((a) => a.id === area.id)
  const top = categories
    .filter((c) => c.products > 0)
    .sort((a, b) => b.products - a.products)
    .slice(0, 8)
  return (
    <>
      <header className="store-header sticky top-0 z-30 bg-card lg:border-b lg:border-line">
        <div className="mx-auto flex h-15 max-w-6xl items-center gap-2 px-4 lg:h-18 lg:gap-5">
          <StaffTapLogo />
          <AreaPicker
            areas={choices}
            current={here ?? null}
            className="ml-auto max-w-[9.5rem] lg:ml-0 lg:max-w-[12rem]"
          />
          <Suspense fallback={<div className="hidden flex-1 lg:block" />}>
            <HeaderSearch className="hidden flex-1 lg:block" />
          </Suspense>
          <nav aria-label="Your account" className="flex items-center gap-0.5 lg:gap-1.5">
            {work && (
              <Link
                href={work[0]}
                className="touch-target inline-flex items-center gap-2 rounded-full px-2 font-semibold hover:bg-surface sm:px-3"
              >
                <Icon name={work[2]} size={22} />
                <span className="max-sm:sr-only">{work[1]}</span>
              </Link>
            )}
            {who.authenticated ? (
              <>
                <Link
                  href="/notifications"
                  aria-label={unread > 0 ? `Notifications, ${unread} unread` : 'Notifications'}
                  className="touch-target relative grid place-items-center rounded-full hover:bg-surface"
                >
                  <Icon name="bell" size={24} />
                  {unread > 0 && (
                    <span
                      aria-hidden="true"
                      className="absolute right-2 top-2 size-2.5 rounded-full border-2 border-white bg-brand-700 box-content"
                    />
                  )}
                </Link>
                {shops && (
                  <div className="hidden md:block">
                    <Menu
                      label="Account menu"
                      summary={
                        <span className="grid size-11 place-items-center rounded-full hover:bg-surface">
                          <Icon name="user" size={25} />
                        </span>
                      }
                    >
                      <ul>
                        {CUSTOMER_MENU.map(([href, label, icon]) => (
                          <li key={href}>
                            <Link
                              href={href}
                              className="touch-target flex items-center gap-2.5 rounded-xl px-3 py-2 font-semibold hover:bg-surface"
                            >
                              <Icon name={icon} size={20} /> {label}
                            </Link>
                          </li>
                        ))}
                      </ul>
                      <form action={signOutAction} className="mt-1 border-t border-line pt-1">
                        <button
                          type="submit"
                          className="touch-target flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left font-semibold text-danger-700 hover:bg-danger-50"
                        >
                          <Icon name="logout" size={20} /> Sign out
                        </button>
                      </form>
                    </Menu>
                  </div>
                )}
              </>
            ) : (
              <span className="hidden items-center gap-1.5 md:flex">
                <Link
                  href="/login"
                  className="touch-target inline-flex items-center whitespace-nowrap rounded-full px-3 font-semibold hover:bg-surface"
                >
                  Sign in
                </Link>
                <ButtonLink href="/signup" size="sm" variant="primary">
                  Create account
                </ButtonLink>
              </span>
            )}
            {shops && <CartLink count={count} />}
          </nav>
        </div>
        <nav aria-label="Categories" className="mx-auto hidden max-w-6xl px-4 lg:block">
          <ul className="flex h-11 flex-wrap items-center gap-x-6 overflow-hidden whitespace-nowrap text-[0.95rem] leading-[2.75rem]">
            <li>
              <Link href="/deals" className="font-bold text-brand-700 hover:underline">
                Deals
              </Link>
            </li>
            <li>
              <Link href="/vendors" className="font-semibold hover:underline">
                Shops
              </Link>
            </li>
            {top.map((c) => (
              <li key={c.slug}>
                <Link href={`/products?category=${c.slug}`} className="hover:underline">
                  {c.name}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      </header>
      <div className="store-search mx-auto w-full max-w-6xl px-4 pb-3 lg:hidden">
        <Suspense fallback={<div className="h-13" />}>
          <HeaderSearch />
        </Suspense>
      </div>
    </>
  )
}
