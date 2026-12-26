import Link from '@/components/ui/link'
import { Icon } from '@/components/ui/icons'

export type Need = { n: number; one: string; many: string; href: string }

/** Only what waits for a person, with the number first. */
export function NeedsYou({ items }: { items: Need[] }) {
  const open = items.filter((i) => i.n > 0)
  if (open.length === 0)
    return (
      <p className="flex items-center gap-3 rounded-[1.35rem] bg-leaf-50 px-5 py-5 font-semibold text-leaf-700">
        <Icon name="check-circle" size={26} className="shrink-0" />
        Nothing is waiting for you.
      </p>
    )
  return (
    <ul className="overflow-hidden rounded-[1.35rem] border border-line bg-card">
      {open.map((i) => (
        <li key={i.href + i.one} className="border-line not-first:border-t">
          <Link
            href={i.href}
            className="flex min-h-16 items-center gap-4 px-4 py-2.5 hover:bg-surface sm:px-5"
          >
            <span className="display nums min-w-9 text-center text-2xl font-extrabold text-brand-700">
              {i.n}
            </span>
            <span className="min-w-0 flex-1 font-semibold">{i.n === 1 ? i.one : i.many}</span>
            <Icon name="chevron-right" size={20} className="shrink-0 text-muted" />
          </Link>
        </li>
      ))}
    </ul>
  )
}
