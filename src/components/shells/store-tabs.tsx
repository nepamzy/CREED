'use client'
import Link from '@/components/ui/link'
import { usePathname } from 'next/navigation'
import { cn } from '@/components/ui/cn'
import { Icon, type IconName } from '@/components/ui/icons'

export type StoreTab = { href: string; label: string; icon: IconName; also?: string[] }

/** The bar at the bottom of a phone. It steps aside on pages that have their own bar there (item, cart, checkout). */
export function StoreTabs({ tabs }: { tabs: StoreTab[] }) {
  const path = usePathname()
  const on = (t: StoreTab) =>
    t.href === '/'
      ? path === '/'
      : [t.href, ...(t.also ?? [])].some((h) => path === h || path.startsWith(`${h}/`))
  const here = tabs.filter(on).sort((a, b) => b.href.length - a.href.length)[0]
  return (
    <nav
      aria-label="Main"
      className="store-tabs fixed inset-x-0 bottom-0 z-30 border-t border-line bg-card pb-[env(safe-area-inset-bottom)] md:hidden"
    >
      <ul className="mx-auto flex max-w-xl px-1">
        {tabs.map((t) => {
          const active = t === here
          return (
            <li key={t.href} className="flex-1">
              <Link
                href={t.href}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'flex min-h-15 flex-col items-center justify-center gap-0.5 py-1.5 text-xs font-semibold',
                  active ? 'text-ink' : 'text-muted',
                )}
              >
                <span
                  className={cn(
                    'grid h-7 w-13 place-items-center rounded-full',
                    active && 'bg-cuke-400',
                  )}
                >
                  <Icon name={t.icon} size={23} />
                </span>
                {t.label}
              </Link>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}
