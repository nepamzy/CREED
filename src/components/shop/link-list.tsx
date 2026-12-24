import Link from '@/components/ui/link'
import { Icon, type IconName } from '@/components/ui/icons'

export type LinkRow = { href: string; icon: IconName; title: string; text?: string; value?: string }

/** A list of places to go, one under the other. */
export function LinkList({ title, rows }: { title?: string; rows: LinkRow[] }) {
  return (
    <section aria-label={title}>
      {title && <h2 className="mb-2 text-lg font-bold">{title}</h2>}
      <ul className="overflow-hidden rounded-[1.35rem] border border-line bg-card">
        {rows.map((r) => (
          <li key={r.href} className="border-line not-first:border-t">
            <Link
              href={r.href}
              className="flex min-h-16 items-center gap-4 px-4 py-3 hover:bg-surface"
            >
              <Icon name={r.icon} size={26} className="shrink-0 text-brand-700" />
              <span className="min-w-0 flex-1">
                <span className="block font-bold">{r.title}</span>
                {r.text && <span className="block text-sm text-muted">{r.text}</span>}
              </span>
              {r.value && <span className="nums shrink-0 font-bold text-leaf-600">{r.value}</span>}
              <Icon name="chevron-right" size={20} className="shrink-0 text-muted" />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}
