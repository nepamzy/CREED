import Link from '@/components/ui/link'
import { Icon } from '@/components/ui/icons'
import type { OrderRider } from '@/server/modules/orders-and-state-machine/queries'

const HOW: Record<string, string> = {
  motorcycle: 'on a motorcycle',
  bicycle: 'on a bicycle',
  tricycle: 'with a Keke',
  car: 'in a car',
  van: 'in a van',
  on_foot: 'on foot',
}

/** Name, vehicle and plate, so that nobody else can say "I am from Creed" at the door. */
export function WhoBringsIt({ rider, orderId }: { rider: OrderRider; orderId: string }) {
  return (
    <div className="rounded-2xl bg-brand-50 px-4 py-3">
      <p className="flex items-center gap-3">
        <Icon name="bike" size={26} className="shrink-0 text-brand-700" />
        <span>
          <b className="block text-lg leading-snug">
            {[rider.name, HOW[rider.vehicle ?? '']].filter(Boolean).join(' ')}
          </b>
          {rider.plate && <span className="nums font-semibold">Plate {rider.plate}</span>}
        </span>
      </p>
      <p className="mt-2 text-sm text-muted">
        Somebody else is at your door? Do not sign and do not pay.{' '}
        <Link className="font-bold text-brand-700 underline" href={`/orders/${orderId}/help`}>
          Tell us
        </Link>
      </p>
    </div>
  )
}
