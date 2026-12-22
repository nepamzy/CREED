import { cn } from '@/components/ui/cn'
import { formatNaira } from '@/lib/money'

export type BillLine = {
  label: string
  kobo: number
  /** money off: shown green with a minus */
  off?: boolean
  note?: string
  /** said instead of a sum that is not known yet */
  text?: string
}

/** A bill that looks like the receipt it becomes: torn at the bottom, the sum at the end. */
export function Bill({
  title,
  lines,
  total,
  children,
  className,
}: {
  title: string
  lines: BillLine[]
  total: { label: string; kobo: number; note?: string }[]
  children?: React.ReactNode
  className?: string
}) {
  return (
    <div className={cn('drop-shadow-[0_1px_0_var(--color-line)]', className)}>
      <div className="zig-bottom zig-sm rounded-t-[1.5rem] bg-surface px-5 pb-9 pt-5 sm:px-6">
        <h2 className="text-lg font-bold">{title}</h2>
        <dl className="mt-3 space-y-2">
          {lines.map((l) => (
            <div key={l.label} className="flex justify-between gap-4">
              <dt>
                {l.label}
                {l.note && <span className="block text-sm text-muted">{l.note}</span>}
              </dt>
              <dd
                className={cn(
                  'nums shrink-0',
                  l.off && 'font-semibold text-leaf-600',
                  l.text && 'text-muted',
                )}
              >
                {l.text ??
                  `${l.off ? '−' : ''}${l.kobo === 0 && !l.off ? 'Free' : formatNaira(l.kobo)}`}
              </dd>
            </div>
          ))}
          {total.map((t, i) => (
            <div
              key={t.label}
              className={cn(
                'flex items-baseline justify-between gap-4',
                i === 0 && 'mt-3 border-t-2 border-ink pt-3',
              )}
            >
              <dt className="font-bold">
                {t.label}
                {t.note && <span className="block text-sm font-normal text-muted">{t.note}</span>}
              </dt>
              <dd className="display shrink-0 text-[1.55rem] font-extrabold leading-tight">
                {formatNaira(t.kobo)}
              </dd>
            </div>
          ))}
        </dl>
        {children}
      </div>
    </div>
  )
}
