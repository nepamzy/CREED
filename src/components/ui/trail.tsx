import { cn } from './cn'
import { Icon, type IconName } from './icons'

/** Where something stands on its way: a few stops in a row, the ones behind it ticked off. */
export function Trail({
  stops,
  at,
  finished,
  className,
}: {
  stops: { name: string; icon: IconName }[]
  /** The stop it is at now, counted from 0. */
  at: number
  finished?: boolean
  className?: string
}) {
  return (
    <ol aria-label="Progress" className={cn('isolate grid auto-cols-fr grid-flow-col', className)}>
      {stops.map((stop, i) => {
        const done = finished || i < at
        const now = !done && i === at
        return (
          <li
            key={stop.name}
            aria-current={now ? 'step' : undefined}
            className="relative flex flex-col items-center gap-2 text-center"
          >
            {i > 0 && (
              <span
                aria-hidden="true"
                className={cn(
                  'absolute right-1/2 top-[1.45rem] h-1 w-full',
                  done || now ? 'bg-leaf-600' : 'bg-line',
                )}
              />
            )}
            <span
              className={cn(
                'relative z-10 grid size-13 place-items-center rounded-full border-4 border-white',
                done && 'bg-leaf-600 text-white',
                now && 'bg-brand-700 text-white',
                !done && !now && 'bg-neutral-100 text-muted',
              )}
            >
              <Icon name={done ? 'check' : stop.icon} size={24} strokeWidth={done ? 2.6 : 1.8} />
            </span>
            <span
              className={cn(
                'text-[0.95rem] leading-tight',
                now ? 'font-bold text-brand-700' : done ? 'font-semibold' : 'text-muted',
              )}
            >
              {stop.name}
              <span className="sr-only">{done ? ', done' : now ? ', now' : ', not yet'}</span>
            </span>
          </li>
        )
      })}
    </ol>
  )
}
