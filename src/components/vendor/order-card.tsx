import { ParcelPhotos } from '@/components/domain/parcel-photos'
import { DeliveryCalls } from '@/components/domain/delivery-calls'
import Link from '@/components/ui/link'
import { inOneLine } from '@/lib/place-words'
import { ProductImage } from '@/components/shop/photo'
import { Badge } from '@/components/ui/badge'
import { ButtonLink } from '@/components/ui/button'
import { Icon } from '@/components/ui/icons'
import { cn } from '@/components/ui/cn'
import { formatNaira } from '@/lib/money'
import { showPhone } from '@/lib/phone'
import { shopStage } from '@/lib/shop-order'
import { lagosDateTime, lagosTime, since } from '@/lib/time'
import type { Destination } from '@/server/modules/orders-and-state-machine/queries'
import { vehicleLabel } from '@/server/modules/riders/rider-details'
import type { ShopOrder } from '@/server/modules/vendors-and-catalogue/shop-desk'
import { ChooseRider } from './choose-rider'
import { DeclineOrder, DeliverMyself, StepButton } from './order-steps'

const ON_THE_WAY = ['PICKED_UP_BY_RIDER', 'EN_ROUTE', 'ARRIVAL_DETECTED']

const Row = ({ label, kobo, off }: { label: string; kobo: number; off?: boolean }) => (
  <div className="flex justify-between gap-4">
    <dt>{label}</dt>
    <dd className="nums">{off ? `−${formatNaira(kobo)}` : formatNaira(kobo)}</dd>
  </div>
)

/** One order as the shop needs it: what to pack, for whom, what it earns, and the next thing to do. */
export function OrderCard({
  o,
  riders,
  to,
}: {
  o: ShopOrder
  riders: { rider_id: string; name: string; on_shift: boolean }[]
  /** Only for a shop that delivers itself. */
  to?: Destination | null
}) {
  const stage = shopStage(o)
  const done = stage.group === 'done'
  const pieces = o.items.reduce((n, i) => n + i.quantity, 0)
  const earns = !['CANCELLED', 'REFUND_PENDING', 'REFUNDED'].includes(o.status)
  return (
    <article
      id={`order-${o.id}`}
      aria-label={`Order ${o.number}`}
      className={cn(
        'flex flex-col rounded-[1.35rem] bg-card',
        stage.group === 'new' ? 'border-2 border-brand-700' : 'border border-line',
      )}
    >
      <header className="flex items-start justify-between gap-3 px-4 pt-4 sm:px-5">
        <div className="min-w-0">
          <h3 className="text-lg font-bold [overflow-wrap:anywhere]">{o.customer ?? 'Customer'}</h3>
          <p className="text-sm text-muted">
            <span className="nums font-semibold text-ink">{o.number}</span>
            <span className="whitespace-nowrap">
              {done ? `, ${lagosDateTime(o.finished_at ?? o.placed_at)}` : ''}
            </span>
          </p>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          <Badge tone={stage.tone}>{stage.title}</Badge>
          {!done && (
            <span className="text-sm text-muted">
              {since(o.placed_at) === 'just now' ? 'just now' : `${since(o.placed_at)} ago`}
            </span>
          )}
        </div>
      </header>

      <ul className="mt-3 space-y-2.5 border-y border-line px-4 py-3.5 sm:px-5">
        {o.items.map((i) => (
          <li key={i.id} className="flex items-center gap-3">
            <span className="size-14 shrink-0 overflow-hidden rounded-xl">
              <ProductImage id={i.product_id ?? ''} photo={i.photo} sizes="56px" />
            </span>
            <span className="display w-9 shrink-0 text-lg font-bold">{i.quantity}×</span>
            <span className="min-w-0">
              <span className="block font-semibold leading-snug [overflow-wrap:anywhere]">
                {i.name}
              </span>
              {i.options.length > 0 && (
                <span className="block text-sm text-muted">{i.options.join(', ')}</span>
              )}
            </span>
          </li>
        ))}
      </ul>

      <div className="flex flex-1 flex-col gap-3.5 px-4 py-4 sm:px-5">
        {!done && (
          <ul className="space-y-1.5 text-[0.95rem]">
            <li className="flex gap-2.5">
              <Icon name="coins" size={20} className="mt-0.5 shrink-0 text-muted" />
              {!o.at_door
                ? 'Paid'
                : o.paid
                  ? 'Paid at the door'
                  : `The customer pays ${o.fulfilment === 'delivery' ? 'at the door' : 'when they collect it'}, through Creed`}
            </li>
            <li className="flex gap-2.5">
              <Icon
                name={o.fulfilment === 'pickup' ? 'store' : 'bike'}
                size={20}
                className="mt-0.5 shrink-0 text-muted"
              />
              <span>
                {o.fulfilment === 'pickup'
                  ? 'The customer comes to your shop'
                  : o.delivery_by === 'creed'
                    ? `A Creed rider takes it to ${o.area ?? 'the customer'}`
                    : `You deliver to ${o.area ?? 'the customer'}`}
                {o.rider && (
                  <span className="block text-sm text-muted">
                    {[o.rider.name, vehicleLabel(o.rider.vehicle), o.rider.plate]
                      .filter(Boolean)
                      .join(', ')}
                  </span>
                )}
              </span>
            </li>
            {o.fulfilment === 'delivery' && o.delivery_by === 'shop' && (
              <li className="flex gap-2.5">
                <Icon name="coins" size={20} className="mt-0.5 shrink-0 text-muted" />
                <span className="font-bold">
                  Delivery price {o.delivery_fee_kobo ? formatNaira(o.delivery_fee_kobo) : 'free'}
                </span>
              </li>
            )}
            {to && (
              <li className="flex gap-2.5">
                <Icon name="pin" size={20} className="mt-0.5 shrink-0 text-muted" />
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  {inOneLine(to.street, to.landmark, to.spot)}
                  {to.receiver_phone && (
                    <a
                      href={`tel:${to.receiver_phone}`}
                      className="touch-target flex items-center font-semibold text-brand-700 hover:underline"
                    >
                      Call {to.receiver_name ?? 'the customer'}, {showPhone(to.receiver_phone)}
                    </a>
                  )}
                </span>
              </li>
            )}
            {ON_THE_WAY.includes(o.status) && (
              <li>
                <DeliveryCalls orderId={o.id} />
              </li>
            )}
            {!['PAID', 'PICKUP_AWAITING_HANDOVER'].includes(o.status) && (
              <li>
                <ParcelPhotos orderId={o.id} only={['packed']} />
              </li>
            )}
            {o.note && (
              <li className="rounded-xl bg-accent-50 px-3 py-2 text-accent-700">“{o.note}”</li>
            )}
            {stage.group === 'pack' && o.auto_ready_at && (
              <li className="flex gap-2.5">
                <Icon name="clock" size={20} className="mt-0.5 shrink-0 text-muted" />
                Shows as ready by itself at {lagosTime(o.auto_ready_at)}
              </li>
            )}
          </ul>
        )}
        {o.reason && done && <p className="text-[0.95rem] text-muted">“{o.reason}”</p>}

        {earns && (
          <details className="group rounded-[1.1rem] bg-surface px-4 py-1">
            <summary className="touch-target flex cursor-pointer list-none items-center justify-between gap-3">
              <span className="font-semibold">
                {done ? 'You earned' : 'You get'}
                <span className="ml-1.5 text-sm font-normal text-muted">
                  {pieces} {pieces === 1 ? 'piece' : 'pieces'}
                </span>
              </span>
              <span className="flex items-center gap-1.5">
                <span className="display nums text-lg font-bold">{formatNaira(o.due_kobo)}</span>
                <Icon
                  name="chevron-down"
                  size={18}
                  className="text-muted transition-transform group-open:rotate-180"
                />
              </span>
            </summary>
            <dl className="space-y-1.5 border-t border-line pb-2 pt-2.5 text-[0.95rem]">
              <Row label="Items" kobo={o.goods_kobo} />
              {o.discount_kobo > 0 && (
                <Row label={`Your code ${o.promo_code ?? ''}`} kobo={o.discount_kobo} off />
              )}
              <Row label="Creed’s commission" kobo={o.commission_kobo} off />
              {o.shop_delivery_kobo > 0 && (
                <Row label="Your delivery fee" kobo={o.shop_delivery_kobo} />
              )}
            </dl>
          </details>
        )}

        {stage.group === 'new' && (
          <div className="mt-auto flex items-start gap-2.5">
            <StepButton orderId={o.id} step="accept" label="Accept" pendingLabel="Accepting…" />
            <DeclineOrder orderId={o.id} paid={o.paid} />
          </div>
        )}
        {stage.group === 'pack' && (
          <div className="mt-auto">
            <StepButton
              orderId={o.id}
              step="mark_ready"
              label="It is packed"
              pendingLabel="Saving…"
            />
          </div>
        )}
        {o.fulfilment === 'delivery' &&
          o.delivery_by === 'shop' &&
          ['READY', 'AWAITING_RIDER'].includes(o.status) && (
            <>
              {riders.length > 0 && (
                <ChooseRider orderId={o.id} riders={riders} current={o.chosen_rider} />
              )}
              <DeliverMyself orderId={o.id} />
              {riders.length === 0 && (
                <p className="text-[0.95rem]">
                  Have a rider?{' '}
                  <Link href="/vendor/riders" className="font-bold text-brand-700 underline">
                    Add them
                  </Link>
                </p>
              )}
            </>
          )}
        {['RIDER_ASSIGNED', 'PICKUP_AWAITING_HANDOVER'].includes(o.status) && (
          <ButtonLink
            href={`/vendor/handover?order=${o.id}#order-${o.id}`}
            size="lg"
            className="mt-auto w-full"
          >
            Hand it over
          </ButtonLink>
        )}
      </div>
    </article>
  )
}
