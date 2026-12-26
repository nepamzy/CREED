import { Icon } from '@/components/ui/icons'
import { formatNaira } from '@/lib/money'
import { distance } from '@/lib/shop-text'
import { since } from '@/lib/time'
import type { Offer } from '@/server/modules/riders/queries'
import { TakeIt } from './job-actions'

/** A parcel that waits for a rider. What it pays and how far it is come first: that is what a rider decides on. */
export function OfferCard({ o }: { o: Offer }) {
  const small = [
    o.to_shop_m != null && `The shop is ${distance(o.to_shop_m)} from you`,
    `${o.pieces} ${o.pieces === 1 ? 'piece' : 'pieces'}`,
    o.size && o.size !== 'small' && (o.size === 'large' ? 'a big parcel' : 'a medium parcel'),
    o.pay_on_delivery && 'the customer pays at the door, in the app',
  ].filter(Boolean)
  const waited = since(o.offered_at)
  return (
    <article
      aria-label={`Delivery ${o.order_number}`}
      className="flex flex-col rounded-[1.35rem] border border-line bg-card p-4 sm:p-5"
    >
      <div className="flex items-start justify-between gap-4">
        {o.pay_kobo != null ? (
          <p>
            <span className="display nums block text-[2.1rem] font-extrabold leading-none">
              {formatNaira(o.pay_kobo)}
            </span>
            <span className="text-muted">for you</span>
          </p>
        ) : (
          <p className="text-lg font-bold">{o.vendor_name} pays you</p>
        )}
        {o.distance_m != null && (
          <p className="nums rounded-full bg-neutral-100 px-3 py-1.5 font-bold">
            {distance(o.distance_m)}
          </p>
        )}
      </div>
      <ol className="relative my-4 space-y-3">
        <span
          aria-hidden="true"
          className="absolute bottom-6 left-[1.05rem] top-6 border-l-2 border-dashed border-line-strong/60"
        />
        <li className="relative flex gap-3">
          <span className="grid size-9 shrink-0 place-items-center rounded-full bg-brand-50 text-brand-700">
            <Icon name="store" size={20} />
          </span>
          <span className="min-w-0">
            <b className="block leading-snug">{o.vendor_name}</b>
            <span className="text-muted">{o.pickup_area ?? o.pickup}</span>
          </span>
        </li>
        <li className="relative flex gap-3">
          <span className="grid size-9 shrink-0 place-items-center rounded-full bg-cuke-100 text-leaf-700">
            <Icon name="pin" size={20} />
          </span>
          <span className="self-center font-bold leading-snug">
            {o.deliver_to ?? 'The customer'}
          </span>
        </li>
      </ol>
      <p className="mb-4 text-sm text-muted">
        {small.join(', ')}.{waited !== 'just now' && ` Waiting for ${waited}.`}
      </p>
      <div className="mt-auto">
        <TakeIt orderId={o.order_id} />
      </div>
    </article>
  )
}
