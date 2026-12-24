import Link from '@/components/ui/link'
import { PageHeader } from '@/components/ui/card'
import { Icon } from '@/components/ui/icons'
import type { NavItem } from './nav-config'

/** Every destination of a workplace as plain links. Showing a link never grants access: each page still enforces its own policy. */
export function NavMenu({ title, items }: { title: string; items: NavItem[] }) {
  const groups = [...new Set(items.map((i) => i.group))]
  return (
    <>
      <PageHeader title={title} />
      <nav
        aria-label={title}
        className="grid grid-cols-1 items-start gap-5 sm:grid-cols-2 lg:grid-cols-3"
      >
        {groups.map((g) => (
          <ul
            key={g ?? ''}
            className="overflow-hidden rounded-[1.35rem] border border-line bg-card"
          >
            {items
              .filter((i) => i.group === g)
              .map((i) => (
                <li key={i.href} className="border-line not-first:border-t">
                  <Link
                    href={i.href}
                    className="flex min-h-15 items-center gap-3.5 px-4 font-semibold hover:bg-surface"
                  >
                    <Icon name={i.icon} className="text-brand-700" />
                    <span className="flex-1">{i.label}</span>
                    <Icon name="chevron-right" size={18} className="text-muted" />
                  </Link>
                </li>
              ))}
          </ul>
        ))}
      </nav>
    </>
  )
}
