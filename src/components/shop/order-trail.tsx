import type { IconName } from '@/components/ui/icons'
import { Trail } from '@/components/ui/trail'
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
  return (
    <Trail
      stops={stepNames(fulfilment).map((name, i) => ({ name, icon: icons[i]! }))}
      at={stage.step}
      finished={stage.mood === 'done'}
      className={className}
    />
  )
}
