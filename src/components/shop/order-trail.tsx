import { cn } from '@/components/ui/cn'
import { Icon, type IconName } from '@/components/ui/icons'
import { stepNames, type OrderStage } from '@/lib/order-view'

/** Four stops from "Placed" to "Signed". The last one is a signature: nothing is finished before the customer signs. */
export function OrderTrail({
  stage,
  fulfilment,
  className,
}: {
  stage: OrderStage
  fulfilment: 'pickup' | 'delivery'
  className?: string
}) {
  const icons: IconName[] = [
    'receipt',
    'package',
    fulfilment === 'delivery' ? 'bike' : 'store',
    'pen',
  ]
  const names = stepNames(fulfilment)
  return (
    <ol aria-label="Progress" className={cn('isolate grid grid-cols-4', className)}>
      {names.map((name, i) => {
        const done = stage.mood === 'done' || i < stage.step
        const now = !done && i === stage.step
        return (
          <li
            key={name}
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
              <Icon name={done ? 'check' : icons[i]!} size={24} strokeWidth={done ? 2.6 : 1.8} />
            </span>
            <span
              className={cn(
                'text-[0.95rem] leading-tight',
                now ? 'font-bold text-brand-700' : done ? 'font-semibold' : 'text-muted',
              )}
            >
              {name}
              <span className="sr-only">{done ? ', done' : now ? ', now' : ', not yet'}</span>
            </span>
          </li>
        )
      })}
    </ol>
  )
}
