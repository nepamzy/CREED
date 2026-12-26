import { cn } from '@/components/ui/cn'
import { formatNaira } from '@/lib/money'

/** The price, with the old one struck through when there is a deal. */
export function Price({
  kobo,
  was,
  unit,
  from,
  size = 'md',
  className,
}: {
  kobo: number
  was?: number | null
  unit?: string | null
  /** the cheapest of several kinds */
  from?: boolean
  size?: 'sm' | 'md' | 'xl'
  className?: string
}) {
  const big = size === 'xl'
  return (
    <p className={cn('flex flex-wrap items-baseline gap-x-2 gap-y-0.5', className)}>
      <span
        className={cn(
          'display whitespace-nowrap',
          big
            ? 'text-[2rem] font-extrabold leading-tight'
            : size === 'md'
              ? 'text-[1.08rem]'
              : 'text-base',
        )}
      >
        {from && (
          <span
            className={cn('font-sans font-medium tracking-normal', big ? 'text-lg' : 'text-sm')}
          >
            from{' '}
          </span>
        )}
        {formatNaira(kobo)}
      </span>
      {was && was > kobo ? (
        <s className={cn('whitespace-nowrap text-muted', big ? 'text-lg' : 'text-sm')}>
          <span className="sr-only">Before: </span>
          {formatNaira(was)}
        </s>
      ) : null}
      {unit && <span className={cn('text-muted', big ? 'text-base' : 'text-sm')}>per {unit}</span>}
    </p>
  )
}
