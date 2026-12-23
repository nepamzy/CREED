import Form from 'next/form'
import Link from 'next/link'
import { Button } from './button'
import { cn } from './cn'
import { Icon } from './icons'

/** Chips that are plain links, so every choice has its own address and the back button works. */
export function LinkTabs({
  tabs,
  active,
  label,
}: {
  tabs: { key: string; label: string; href: string; count?: number }[]
  active: string
  label: string
}) {
  return (
    <nav aria-label={label} className="relative -mx-4 mb-5 overflow-x-auto px-4 sm:mx-0 sm:px-0">
      <ul className="flex w-max gap-2 sm:w-auto sm:flex-wrap">
        {tabs.map((t) => (
          <li key={t.key}>
            <Link
              href={t.href}
              aria-current={active === t.key ? 'true' : undefined}
              className={cn(
                'touch-target inline-flex items-center gap-2 rounded-full px-4 font-semibold whitespace-nowrap transition-colors',
                active === t.key
                  ? 'bg-ink text-white'
                  : 'bg-card inset-ring-[1.5px] inset-ring-line-strong/60 hover:bg-surface',
              )}
            >
              {t.label}
              {t.count !== undefined && t.count > 0 && (
                <span
                  className={cn(
                    'nums rounded-full px-2 py-0.5 text-sm',
                    active === t.key ? 'bg-white/20' : 'bg-surface',
                  )}
                >
                  {t.count}
                </span>
              )}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  )
}

/** A search box as a plain form, with the current chip kept in hidden fields. */
export function SearchBar({
  action,
  q,
  label,
  placeholder,
  hidden = {},
}: {
  action: string
  q: string
  label: string
  placeholder: string
  hidden?: Record<string, string | undefined>
}) {
  return (
    <Form action={action} role="search" className="mb-5 flex gap-2">
      <label className="relative min-w-0 flex-1">
        <span className="sr-only">{label}</span>
        <Icon
          name="search"
          size={20}
          className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-muted"
        />
        <input
          type="search"
          name="q"
          defaultValue={q}
          maxLength={80}
          placeholder={placeholder}
          className="h-12 w-full rounded-full border border-line-strong/60 bg-card pl-12 pr-4"
        />
      </label>
      {Object.entries(hidden).map(([k, v]) =>
        v ? <input key={k} type="hidden" name={k} value={v} /> : null,
      )}
      <Button type="submit" variant="secondary" className="shrink-0">
        Search
      </Button>
    </Form>
  )
}
