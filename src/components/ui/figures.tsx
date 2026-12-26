import Link from '@/components/ui/link'
import type { ReactNode } from 'react'
import { cn } from './cn'

export type Figure = {
  label: string
  /** must come from real data */
  value: ReactNode
  note?: ReactNode
  href?: string
  /** percent more or less than the time before; leave out when there is nothing to compare with */
  change?: number | null
}

/** Percent more or less, or null when there was nothing before. */
export const changeOf = (now: number, before: number): number | null =>
  before > 0 ? Math.round(((now - before) * 100) / before) : null

/** A few numbers that belong together, in one panel divided by lines. */
export function Figures({ items, className }: { items: Figure[]; className?: string }) {
  return (
    <dl
      className={cn(
        'mb-8 flex flex-wrap gap-px overflow-hidden rounded-[1.35rem] border border-line bg-line',
        className,
      )}
    >
      {items.map((f) => (
        <div
          key={f.label}
          className={cn(
            'relative min-w-0 flex-1 basis-[calc(50%-1px)] bg-card px-4 py-4 sm:px-5 lg:basis-[calc(25%-1px)]',
            f.href && 'transition-colors hover:bg-surface',
          )}
        >
          <dt className="text-sm text-muted">
            {f.href ? (
              <Link
                href={f.href}
                className="font-semibold text-brand-700 after:absolute after:inset-0"
              >
                {f.label}
              </Link>
            ) : (
              f.label
            )}
          </dt>
          <dd className="mt-1">
            <span className="display nums block text-[clamp(1.05rem,4.6vw,1.6rem)] font-bold leading-tight [overflow-wrap:anywhere]">
              {f.value}
            </span>
            {f.change !== undefined && f.change !== null && (
              <span
                className={cn(
                  'mt-1 block text-sm font-semibold',
                  f.change > 0 ? 'text-leaf-700' : f.change < 0 ? 'text-danger-700' : 'text-muted',
                )}
              >
                {f.change === 0
                  ? 'The same as before'
                  : `${Math.abs(f.change)}% ${f.change > 0 ? 'more' : 'less'} than before`}
              </span>
            )}
            {f.note && <span className="mt-0.5 block text-sm text-muted">{f.note}</span>}
          </dd>
        </div>
      ))}
    </dl>
  )
}
