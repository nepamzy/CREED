import { ParcelPhotos } from '@/components/domain/parcel-photos'
import type { Metadata } from 'next'
import { AutoRefresh } from '@/components/domain/auto-refresh'
import { CustomerCall } from '@/components/domain/customer-call'
import { FindByCode } from '@/components/domain/find-by-code'
import { PayAtDoorNotice } from '@/components/domain/pay-at-door-notice'
import { PickupHandoverCard } from '@/components/domain/pickup-handover-card'
import { RiderPickupCard } from '@/components/domain/rider-pickup-card'
import { directionsUrl } from '@/lib/directions'
import { ShopDropMap } from '@/components/domain/shop-drop-map'
import { ShopRiderMap } from '@/components/domain/shop-rider-map'
import { Alert } from '@/components/ui/alert'
import { ButtonLink } from '@/components/ui/button'
import { Card, PageHeader } from '@/components/ui/card'
import { Section } from '@/components/ui/section'
import { Icon } from '@/components/ui/icons'
import { EmptyState } from '@/components/ui/states'
import { showPhone } from '@/lib/phone'
import { inOneLine } from '@/lib/place-words'
import { deliverySteps } from '@/server/modules/orders-and-state-machine/delivery-steps'
import { pageStamp } from '@/server/modules/engagement/queries'
import {
  getDestination,
  getOrder,
  listOrders,
} from '@/server/modules/orders-and-state-machine/queries'
import { listPendingRiderPickups, riderOnTheWay } from '@/server/modules/riders/queries'
import { getMyVendor } from '@/server/modules/vendors-and-catalogue/vendor-queries'

export const metadata: Metadata = { title: 'Handover' }

const WAITING = 'PICKUP_AWAITING_HANDOVER'
/** Customers on one page. An order that was opened from its card or found by its code is always there. */
const CARDS = 40

export default async function ShopHandover({
  searchParams,
}: {
  searchParams: Promise<{ done?: string; order?: string }>
}) {
  const [{ done, order }, vendor] = await Promise.all([searchParams, getMyVendor()])
  const [stamp, listed, riders] = vendor
    ? await Promise.all([
        pageStamp('shop', vendor.id),
        listOrders({
          vendorId: vendor.id,
          statuses: [WAITING],
          oldestFirst: true,
          limit: CARDS + 1,
        }),
        listPendingRiderPickups(),
      ])
    : [null, [], []]
  const customers = listed.slice(0, CARDS)
  if (order && vendor && !customers.some((o) => o.id === order)) {
    const asked = (await getOrder(order))?.order
    if (asked?.vendor_id === vendor.id && asked.status === WAITING) customers.unshift(asked)
  }
  // the maps further down ask for themselves
  const places = await Promise.all(riders.slice(0, 12).map((r) => riderOnTheWay(r.order_id)))
  return (
    <>
      {vendor && <AutoRefresh page="shop" id={vendor.id} stamp={stamp} everySeconds={5} />}
      <PageHeader
        title="Handover"
        subtitle="Nothing leaves your shop without a signature or a code."
      />
      {(done === 'rider' || done === 'pickup') && (
        <Alert tone="success" title="Handed over" className="mb-6">
          {done === 'rider'
            ? 'The parcel is with the rider and on its way.'
            : 'The customer has it. The money is yours now.'}
        </Alert>
      )}
      {riders.length === 0 && customers.length === 0 && (
        <EmptyState
          icon="check-circle"
          title="Nobody is collecting right now"
          action={<ButtonLink href="/vendor/orders">See your orders</ButtonLink>}
        >
          Riders and customers appear here as soon as an order is ready.
        </EmptyState>
      )}
      {riders.length > 0 && (
        <Section title="Riders" id="riders">
          <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-2">
            {riders.map((p, i) => (
              <Card key={p.order_id} id={`order-${p.order_id}`} className="scroll-mt-20 space-y-4">
                <div>
                  <h3 className="text-lg font-bold">{p.rider_name}</h3>
                  <p className="text-muted">
                    collects <span className="nums font-semibold text-ink">{p.order_number}</span>.
                    Give it to nobody else.
                  </p>
                </div>
                <ShopRiderMap
                  orderId={p.order_id}
                  first={places[i] ?? null}
                  mapKey={process.env.ARCGIS_API_KEY ?? null}
                />
                <ParcelPhotos orderId={p.order_id} only={['packed']} />
                <RiderPickupCard orderId={p.order_id} />
              </Card>
            ))}
          </div>
        </Section>
      )}
      {customers.length > 0 && (
        <Section title="Customers" id="customers">
          {customers.length > 1 && <FindByCode />}
          <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-2">
            {customers.map((o) => (
              <Card key={o.id} id={`order-${o.id}`} className="scroll-mt-20 space-y-4">
                <h3 className="nums text-lg font-bold">{o.order_number}</h3>
                {o.fulfilment === 'delivery' ? (
                  <TakeItThere orderId={o.id} paysAtDoor={o.payment_timing === 'on_delivery'} />
                ) : (
                  <>
                    {o.payment_timing === 'on_delivery' && <PayAtDoorNotice orderId={o.id} />}
                    <ParcelPhotos orderId={o.id} />
                    <PickupHandoverCard orderId={o.id} />
                  </>
                )}
              </Card>
            ))}
          </div>
          {listed.length > CARDS && (
            <p className="mt-5 rounded-[1.1rem] bg-surface px-4 py-3 text-muted">
              More customers are waiting than fit here. Type their code above, or open the order on
              your Orders page.
            </p>
          )}
        </Section>
      )}
    </>
  )
}

/** For a shop that brings it itself: call, then go, then photograph the parcel and hand it over. */
async function TakeItThere({ orderId, paysAtDoor }: { orderId: string; paysAtDoor: boolean }) {
  const [to, steps] = await Promise.all([getDestination(orderId), deliverySteps(orderId)])
  const who = to?.receiver_name ?? 'the customer'
  const called = !!steps?.called
  return (
    <div className="space-y-3">
      <p>
        <b>{called ? `Take it to ${who}, then finish it here.` : `${who} is expecting it here.`}</b>
        {to && (
          <span className="block text-muted [overflow-wrap:anywhere]">
            {[inOneLine(to.spot, to.street), to.landmark, to.area].filter(Boolean).join(', ')}
          </span>
        )}
      </p>
      {to?.receiver_phone && (
        <ButtonLink href={`tel:${to.receiver_phone}`} variant="secondary">
          <Icon name="phone" size={20} /> Call {who}, {showPhone(to.receiver_phone)}
        </ButtonLink>
      )}
      {!called && <CustomerCall orderId={orderId} who={who} />}
      {called && to && to.lat != null && (
        <>
          <ShopDropMap orderId={orderId} mapKey={process.env.ARCGIS_API_KEY ?? null} />
          <p className="text-sm text-muted">
            Keep this page open on the way: {who} sees you coming.
          </p>
          <ButtonLink
            href={directionsUrl({
              lat: to.kind === 'area' ? null : to.lat,
              lng: to.kind === 'area' ? null : to.lng,
              words: [to.spot, to.street, to.landmark, to.area],
            })}
            target="_blank"
            rel="noopener noreferrer"
            variant="secondary"
          >
            <Icon name="map" size={20} /> Show me the way
          </ButtonLink>
        </>
      )}
      <ParcelPhotos orderId={orderId} only={called ? ['packed', 'handover'] : ['packed']} />
      {called && paysAtDoor && <PayAtDoorNotice orderId={orderId} />}
      {called && steps?.handover && <PickupHandoverCard orderId={orderId} />}
      {called && !(steps.packed && steps.handover) && (
        <p className="rounded-2xl bg-accent-50 px-4 py-3">
          Photograph the parcel packed, and again at the door. The signature opens after that.
        </p>
      )}
    </div>
  )
}
