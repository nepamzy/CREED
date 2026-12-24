import type { Metadata } from 'next'
import { AutoRefresh } from '@/components/domain/auto-refresh'
import { FindByCode } from '@/components/domain/find-by-code'
import { PayAtDoorNotice } from '@/components/domain/pay-at-door-notice'
import { PickupHandoverCard } from '@/components/domain/pickup-handover-card'
import { RiderPickupCard } from '@/components/domain/rider-pickup-card'
import { ShopRiderMap } from '@/components/domain/shop-rider-map'
import { Alert } from '@/components/ui/alert'
import { ButtonLink } from '@/components/ui/button'
import { Card, PageHeader } from '@/components/ui/card'
import { Section } from '@/components/ui/section'
import { EmptyState } from '@/components/ui/states'
import { pageStamp } from '@/server/modules/engagement/queries'
import { getOrder, listOrders } from '@/server/modules/orders-and-state-machine/queries'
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
                {o.fulfilment === 'delivery' && (
                  <p className="text-muted">Take it to the customer, then finish it here.</p>
                )}
                {o.payment_timing === 'on_delivery' && <PayAtDoorNotice orderId={o.id} />}
                <PickupHandoverCard orderId={o.id} />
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
