import Link from '@/components/ui/link'
import type { ReactNode } from 'react'
import { signOutAction } from '@/server/modules/identity-and-access/actions'
import { pushConfig } from '@/server/modules/engagement/push'
import { loadMe } from '@/server/modules/identity-and-access/guard'
import { Icon } from '@/components/ui/icons'
import { Logo } from '@/components/ui/logo'
import { AppOffer } from './app-offer'
import { MobileDrawer } from './drawer'
import { Menu } from './menu'
import type { NavItem } from './nav-config'
import { BottomNav, SidebarNav } from './nav-links'
import { SHELL_THEMES, type ShellTheme } from './theme'
import { BackBar } from './back-bar'

const LINK =
  'touch-target flex items-center gap-2.5 rounded-xl px-3 py-2 font-semibold hover:bg-surface'

/**
 * The frame of the three workplaces (shop, rider, administration): side bar on a computer, header, drawer and bottom bar on a phone.
 * Nothing here grants access: every area still enforces its own policy.
 */
export async function AppShell({
  name,
  items,
  moreHref,
  children,
  signedInAs,
  theme,
}: {
  /** The shop's or the workplace's name. */
  name: string
  items: NavItem[]
  /** Page listing every destination; used by the phone bar when there are more than five. */
  moreHref?: string
  children: ReactNode
  signedInAs?: string
  theme: ShellTheme
}) {
  const { unread } = await loadMe()
  const t = SHELL_THEMES[theme]
  return (
    <div className="on-petal min-h-dvh md:grid md:grid-cols-[16rem_1fr]">
      <aside
        data-menu-scroll
        className={`on-dark sticky top-0 hidden h-dvh overflow-y-auto p-4 md:flex md:flex-col ${t.aside}`}
      >
        <Logo tone="light" className="mb-4 mt-1 self-start" />
        <p className={`mb-4 px-3 text-sm font-semibold ${t.label}`}>{name}</p>
        <SidebarNav items={items} theme={theme} />
      </aside>
      <div className="min-w-0">
        <header className="sticky top-0 z-30 flex items-center gap-2 border-b border-line bg-card px-4 py-2 sm:gap-3">
          <MobileDrawer items={items} theme={theme} name={name} />
          <Logo height={30} className="md:hidden" />
          <span
            className={`inline-flex min-w-0 items-center gap-1.5 rounded-full px-3 py-1 text-sm font-bold ${t.chip}`}
            data-testid="area-chip"
          >
            <Icon name={t.chipIcon} size={16} className="shrink-0" />
            {t.chipLabel}
          </span>
          <div className="ml-auto flex items-center gap-1 sm:gap-2">
            {theme !== 'rider' && (
              <Link
                href="/"
                className="touch-target hidden items-center gap-2 rounded-full px-3 font-semibold hover:bg-surface sm:inline-flex"
              >
                <Icon name="bag" size={20} /> Shop front
              </Link>
            )}
            <Link
              href="/notifications"
              aria-label={unread > 0 ? `Notifications, ${unread} unread` : 'Notifications'}
              className="touch-target relative grid place-items-center rounded-full hover:bg-surface"
            >
              <Icon name="bell" size={23} />
              {unread > 0 && (
                <span
                  aria-hidden="true"
                  className="absolute right-0 top-0.5 grid h-5 min-w-5 place-items-center rounded-full bg-brand-700 px-1 text-xs font-bold text-white"
                >
                  {unread > 99 ? '99+' : unread}
                </span>
              )}
            </Link>
            <Menu
              label="Account menu"
              summary={
                <span className="display grid size-10 place-items-center rounded-full bg-ink text-cuke-400">
                  {(signedInAs?.trim()[0] ?? 'C').toUpperCase()}
                </span>
              }
            >
              {signedInAs && (
                <p className="truncate px-3 py-2 text-sm text-muted" title={signedInAs}>
                  Signed in as <span className="font-semibold text-ink">{signedInAs}</span>
                </p>
              )}
              <ul>
                <li>
                  <Link href="/account" className={LINK}>
                    <Icon name="user" size={19} /> My account
                  </Link>
                </li>
                <li>
                  <Link href="/account/security" className={LINK}>
                    <Icon name="shield" size={19} /> Security
                  </Link>
                </li>
                <li>
                  <Link href="/" className={LINK}>
                    <Icon name="bag" size={19} /> Shop front
                  </Link>
                </li>
              </ul>
              <form action={signOutAction} className="mt-1 border-t border-line pt-1">
                <button type="submit" className={`${LINK} w-full text-left text-danger-700`}>
                  <Icon name="logout" size={19} /> Sign out
                </button>
              </form>
            </Menu>
          </div>
        </header>
        <div className="mx-auto max-w-6xl px-4">
          <AppOffer
            publicKey={pushConfig()?.publicKey ?? null}
            to={theme === 'vendor' ? 'shop' : theme}
          />
        </div>
        <main id="main" className="mx-auto max-w-6xl px-4 py-6 pb-28 md:pb-12">
          <BackBar
            home={theme === 'vendor' ? '/vendor' : theme === 'rider' ? '/rider' : '/admin'}
            className="mb-4"
          />
          {children}
        </main>
      </div>
      <BottomNav items={items} moreHref={moreHref} />
    </div>
  )
}
