import { ParcelPhotos } from '@/components/domain/parcel-photos'
import { CustomerCall } from '@/components/domain/customer-call'
import { DeliveryCalls } from '@/components/domain/delivery-calls'
import { RiderPaymentGate } from '@/components/domain/pay-at-door-notice'
import { ButtonLink } from '@/components/ui/button'
import { Icon } from '@/components/ui/icons'
import { Trail } from '@/components/ui/trail'
import { directionsUrl } from '@/lib/directions'
import { formatNaira } from '@/lib/money'
import { showPhone } from '@/lib/phone'
import { distance } from '@/lib/shop-text'
import { deliverySteps } from '@/server/modules/orders-and-state-machine/delivery-steps'
import { riderCustomerContact } from '@/server/modules/riders/contact'
import type { Assignment } from '@/server/modules/riders/queries'
import { Collect } from './collect'
import { inOneLine, withArea } from '@/lib/place-words'
import { Handoff } from './handoff'
import { IAmThere, JobTrouble, StartTrip } from './job-actions'
import { JobMap } from './job-map'

const call = (phone: string) => `tel:${phone.replace(/[^0-9+]/g, '')}`
const STOPS = [
  { name: 'Collect', icon: 'store' as const },
  { name: 'Ride', icon: 'bike' as const },
  { name: 'Hand over', icon: 'pen' as const },
]

/** One delivery, showing only what the rider needs at this moment: where to go, whom to call and the one next thing to do. */
export async function JobCard({ a, first }: { a: Assignment; first: boolean }) {
  const collecting = a.status === 'accepted'
  const there = !!a.arrival_detected_at
  const [c, steps] = await Promise.all([
    riderCustomerContact(a.assignment_id),
    deliverySteps(a.order_id),
  ])
  const toCall = collecting && !steps?.called
  const name = c?.name ?? a.receiver_name ?? 'The customer'
  const firstName = c?.name || a.receiver_name ? name.split(' ')[0] : 'the customer'
  const address = inOneLine(a.spot, a.street)
  const way = collecting
    ? directionsUrl({ lat: a.pickup_lat, lng: a.pickup_lng, words: [a.pickup, a.pickup_area] })
    : directionsUrl({
        lat: a.dest_kind === 'area' ? null : a.dest_lat,
        lng: a.dest_kind === 'area' ? null : a.dest_lng,
        words: [address || a.landmark, a.deliver_to],
      })
  return (
    <article
      id={`order-${a.order_id}`}
      aria-label={`Delivery ${a.order_number}`}
      className="scroll-mt-20 rounded-[1.35rem] border border-line bg-card p-4 sm:p-6"
    >
      <Trail stops={STOPS} at={collecting ? 0 : there ? 2 : 1} className="mb-5" />

      {!there && (
        <>
          <p className="text-muted">{collecting ? 'Collect it from' : 'Take it to'}</p>
          <h3 className="text-xl font-bold leading-tight [overflow-wrap:anywhere]">
            {collecting ? a.vendor_name : name}
          </h3>
          <p className="mt-1 text-lg leading-snug [overflow-wrap:anywhere]">
            {collecting
              ? withArea(a.pickup, a.pickup_area)
              : [address, a.deliver_to].filter(Boolean).join(', ')}
          </p>
          {!collecting && a.landmark && (
            <p className="mt-1 flex items-start gap-2 leading-snug text-muted">
              <Icon name="pin" size={20} className="mt-0.5 shrink-0" /> {a.landmark}
            </p>
          )}
          {!collecting && (a.instructions || c?.note) && (
            <p className="mt-3 rounded-2xl bg-brand-50 px-4 py-3">
              <Icon name="info" size={20} className="mr-2 inline align-[-0.3em] text-brand-700" />
              {[c?.note, a.instructions].filter(Boolean).join(' ')}
            </p>
          )}
          <div className="mt-4">
            <JobMap
              assignmentId={a.assignment_id}
              mapKey={process.env.ARCGIS_API_KEY ?? null}
              open={first}
            >
              <ButtonLink href={way} target="_blank" rel="noopener noreferrer" variant="secondary">
                <Icon name="map" size={20} /> Show me the way
              </ButtonLink>
              {collecting && a.shop_phone && (
                <ButtonLink href={call(a.shop_phone)} variant="secondary">
                  <Icon name="phone" size={20} /> Call the shop
                </ButtonLink>
              )}
              {!collecting && c?.phone && (
                <ButtonLink
                  href={call(c.phone)}
                  variant="secondary"
                  aria-label={`Call ${name}, ${showPhone(c.phone)}`}
                >
                  <Icon name="phone" size={20} /> Call {firstName}
                </ButtonLink>
              )}
              {!collecting && c?.buyer?.phone && (
                <ButtonLink href={call(c.buyer.phone)} variant="secondary">
                  <Icon name="phone" size={20} /> Call {c.buyer.name?.split(' ')[0] ?? 'the buyer'},
                  who paid
                </ButtonLink>
              )}
            </JobMap>
          </div>
        </>
      )}

      <div className="mt-5 space-y-4">
        {a.status !== 'accepted' && <DeliveryCalls orderId={a.order_id} />}
        {toCall && (
          <div className="space-y-3">
            <p className="leading-snug [overflow-wrap:anywhere]">
              <span className="block text-muted">{name} is expecting it at</span>
              <b>{[address, a.landmark, a.deliver_to].filter(Boolean).join(', ')}</b>
            </p>
            {c?.phone && (
              <ButtonLink href={call(c.phone)} size="lg" className="w-full">
                <Icon name="phone" size={20} /> Call {firstName}, {showPhone(c.phone)}
              </ButtonLink>
            )}
            <CustomerCall orderId={a.order_id} who={firstName ?? 'the customer'} />
          </div>
        )}
        <ParcelPhotos orderId={a.order_id} only={there ? ['handover'] : []} />
        {collecting && !toCall && steps?.packed && <Collect />}
        {collecting && !toCall && !steps?.packed && (
          <p className="rounded-2xl bg-surface px-4 py-3">
            The shop photographs the parcel before you take it. It shows here when they have.
          </p>
        )}
        {a.status === 'picked_up' && <StartTrip assignmentId={a.assignment_id} />}
        {a.status === 'en_route' && !there && <IAmThere assignmentId={a.assignment_id} />}
        {there && (
          <div className="space-y-4">
            <h3 className="text-xl font-bold leading-tight">
              Hand it to {name === 'The customer' ? 'the customer' : name}
            </h3>
            {c?.phone && (
              <ButtonLink href={call(c.phone)} variant="secondary">
                <Icon name="phone" size={20} /> Call {firstName}
              </ButtonLink>
            )}
            {steps?.handover ? (
              <RiderPaymentGate orderId={a.order_id}>
                <Handoff orderId={a.order_id} receiver={c?.name ?? a.receiver_name} />
              </RiderPaymentGate>
            ) : (
              <p className="rounded-2xl bg-accent-50 px-4 py-3">
                Photograph the parcel before you hand it over.
              </p>
            )}
          </div>
        )}
      </div>

      <footer className="mt-5 border-t border-line pt-3">
        <p className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <span className="text-muted">
            <span className="nums font-semibold text-ink">{a.order_number}</span>, {a.pieces}{' '}
            {a.pieces === 1 ? 'piece' : 'pieces'}
            {a.distance_m != null && `, ${distance(a.distance_m)}`}
          </span>
          {a.pay_kobo != null && (
            <span>
              You earn <b className="display nums text-lg">{formatNaira(a.pay_kobo)}</b>
            </span>
          )}
        </p>
        <JobTrouble assignmentId={a.assignment_id} canGiveBack={collecting} />
      </footer>
    </article>
  )
}
