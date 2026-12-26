import { ButtonLink } from '@/components/ui/button'
import { Icon } from '@/components/ui/icons'
import { showPhone } from '@/lib/phone'
import { deliveryCalls } from '@/server/modules/orders-and-state-machine/calls'

/** One button for each person of a delivery that is on its way. */
export async function DeliveryCalls({ orderId }: { orderId: string }) {
  const calls = await deliveryCalls(orderId)
  if (calls.length === 0) return null
  return (
    <ul className="flex flex-wrap gap-2">
      {calls.map((c) => (
        <li key={c.phone + c.who}>
          <ButtonLink href={`tel:${c.phone}`} variant="secondary">
            <Icon name="phone" size={20} /> Call {c.who}, {showPhone(c.phone)}
          </ButtonLink>
        </li>
      ))}
    </ul>
  )
}
