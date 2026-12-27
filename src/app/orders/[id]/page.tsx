import { ParcelPhotos } from '@/components/domain/parcel-photos'
import { DeliveryCalls } from '@/components/domain/delivery-calls'
import type { Metadata } from 'next'
import { inOneLine } from '@/lib/place-words'
import Link from '@/components/ui/link'
import { notFound } from 'next/navigation'
import type { ReactNode } from 'react'
import { AutoRefresh } from '@/components/domain/auto-refresh'
import { CustomerDeliveryQr } from '@/components/domain/customer-delivery-qr'
import { CustomerScanButton } from '@/components/domain/customer-scan-button'
import { ReviewForm } from '@/components/domain/engagement-forms'
import { HandoverChoice } from '@/components/domain/handover-choice'
import { ORDER_STATES } from '@/components/domain/order-status'
import { OrderTracking } from '@/components/domain/order-tracking'
import { WhoBringsIt } from '@/components/domain/who-brings-it'
import { PickupShopMap } from '@/components/domain/pickup-shop-map'
import { QrImage } from '@/components/domain/qr-image'
import { PICKUP_ORDER_QR_PREFIX } from '@/components/domain/qr-scan-button'
import { ActionForm } from '@/components/forms/action-form'
import { Bill } from '@/components/shop/bill'
import { CheckPayment, StillOnItsWay } from '@/components/shop/check-payment'
import { OrderTrail } from '@/components/shop/order-trail'
import { ProductImage } from '@/components/shop/photo'
import { ShareLocation } from '@/components/shop/share-location'
import { SignatureArt } from '@/components/shop/signature-art'
import { ButtonLink } from '@/components/ui/button'
import { cn } from '@/components/ui/cn'
import { ConfirmAction } from '@/components/ui/confirm-action'
import { Icon } from '@/components/ui/icons'
import { mockPaymentsAllowed, paystackConfig, paystackIsLive } from '@/lib/env'
import { formatNaira } from '@/lib/money'
import { orderBill, orderStage } from '@/lib/order-view'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { lagosDateTime, lagosTime, reportWindowEnd } from '@/lib/time'
import {
  cancelOrderAction,
  mockPayAction,
  orderAgainAction,
} from '@/server/modules/cart-and-checkout/actions'
import { myOrderReview, pageStamp } from '@/server/modules/engagement/queries'
import {
  getDestination,
  getOrder,
  getOrderRider,
  getPickupCode,
  shopSlugs,
} from '@/server/modules/orders-and-state-machine/queries'
import { payWithPaystackAction } from '@/server/modules/payments/actions'
import type { PaymentView } from '@/server/modules/payments/pay-on-delivery'
import { productCards } from '@/server/modules/shop/queries'
import { getMyOrderRefunds } from '@/server/modules/support/queries'

export const metadata: Metadata = { title: 'Your order' }

const ENDED = ['COMPLETED', 'CANCELLED', 'REFUND_PENDING', 'REFUNDED', 'PARTIALLY_REFUNDED']
const RIDING = ['PICKED_UP_BY_RIDER', 'EN_ROUTE', 'ARRIVAL_DETECTED']
const WITH_RIDER = ['RIDER_ASSIGNED', ...RIDING, 'AWAITING_RECIPIENT_PROOF']
const ARRIVED = ['ARRIVAL_DETECTED', 'AWAITING_RECIPIENT_PROOF']
const BEFORE_HANDOVER = [
  'PAID',
  'VENDOR_REVIEW',
  'ACCEPTED',
  'PREPARING',
  'READY',
  'PICKUP_AWAITING_HANDOVER',
]

/** The one thing to do now stands out; everything else on the page is quiet. */
function Panel({
  id,
  title,
  children,
  loud,
}: {
  id?: string
  title: string
  children: ReactNode
  loud?: boolean
}) {
  return (
    <section
      id={id}
      aria-label={title}
      className={cn(
        'scroll-mt-24 rounded-[1.5rem] p-5 sm:p-6',
        loud ? 'inset-ring-2 inset-ring-brand-700' : 'border border-line',
      )}
    >
      <h2 className="mb-3 text-xl font-bold">{title}</h2>
      {children}
    </section>
  )
}

function PayButtons({ orderId, sum }: { orderId: string; sum: number }) {
  const hidden = <input type="hidden" name="orderId" value={orderId} />
  if (paystackConfig())
    return (
      <div className="space-y-3">
        <ActionForm
          action={payWithPaystackAction}
          submitLabel={`Pay ${formatNaira(sum)}${paystackIsLive() ? '' : ' (test, no real money)'}`}
          pendingLabel="Opening the payment page…"
          size="lg"
        >
          {hidden}
        </ActionForm>
        <CheckPayment orderId={orderId} />
      </div>
    )
  if (mockPaymentsAllowed())
    return (
      <ActionForm
        action={mockPayAction}
        submitLabel="Pretend to pay (this computer only)"
        pendingLabel="Paying…"
        size="lg"
      >
        {hidden}
      </ActionForm>
    )
  return (
    <p className="rounded-2xl bg-warning-50 px-4 py-3 font-semibold text-warning-700">
      Online payment is not open yet.
    </p>
  )
}

const Code = ({ code }: { code: string }) => (
  <p
    className="display text-4xl tracking-[0.12em]"
    aria-label={`Pickup code ${code.split('').join(' ')}`}
  >
    {code}
  </p>
)

export default async function OrderPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ paying?: string }>
}) {
  const [{ id }, { paying }] = await Promise.all([params, searchParams])
  // asked first, so that a change while the page is being drawn is not missed
  const [stamp, found] = await Promise.all([pageStamp('order', id), getOrder(id)])
  if (!found) notFound()
  const { order, items, history } = found
  const delivery = order.fulfilment === 'delivery'
  const [view, to, slugs, cards, pickup, review, money, rider, tried] = await Promise.all([
    createSupabaseServerClient().then((sb) => sb.rpc('order_payment_view', { p_order: order.id })),
    delivery ? getDestination(order.id) : null,
    shopSlugs([order.vendor_id]),
    productCards([...new Set(items.flatMap((i) => (i.product_id ? [i.product_id] : [])))], null),
    order.status === 'PICKUP_AWAITING_HANDOVER' ? getPickupCode(order.id) : null,
    ['COMPLETED', 'PARTIALLY_REFUNDED'].includes(order.status) ? myOrderReview(order.id) : null,
    getMyOrderRefunds(order.id),
    delivery && WITH_RIDER.includes(order.status) ? getOrderRider(order.id) : null,
    order.status === 'CANCELLED'
      ? createSupabaseServerClient()
          .then((sb) => sb.rpc('my_payment_state', { p_order: order.id }))
          .then((r) => r.data as string | null)
      : null,
  ])
  const pay = view.data as PaymentView
  const charge = pay?.charge_kobo ?? 0
  const paid = pay?.paid === true
  const shopBrings =
    delivery && order.delivery_by === 'shop' && order.status === 'PICKUP_AWAITING_HANDOVER'
  const unpaid = order.status === 'PENDING_PAYMENT'
  const ended = ENDED.includes(order.status)
  // an order that is paid when it is received: is it paid yet, and is this the moment to pay?
  const owes = pay?.pay_at_door === true && !paid && !ended
  const payNow = unpaid || (owes && pay?.can_pay_now === true)
  const part = pay?.upfront_kobo ?? null
  const dueKobo = !pay || (unpaid && !part) ? order.total_kobo : pay.amount_kobo
  // the first of the two payments: only the delivery fee can be paid now
  const feeDue = owes && pay !== null && !pay.fee_paid && pay.amount_kobo < pay.total_kobo
  const stage = orderStage({ status: order.status, fulfilment: order.fulfilment, owes, paid })
  const arrived = delivery && ARRIVED.includes(order.status)
  const collecting = order.status === 'PICKUP_AWAITING_HANDOVER'
  const photo = new Map((cards ?? []).map((c) => [c.id, c.photo]))
  const shop = slugs.get(order.vendor_id)
  const mapKey = process.env.ARCGIS_API_KEY ?? null

  const declined = [...history]
    .reverse()
    .find(
      (h) =>
        h.to_status === 'CANCELLED' && /^(vendor_rejected|staff_cancelled)/.test(h.reason ?? ''),
    )
  const byCreed = declined?.reason?.startsWith('staff_cancelled') === true
  const declineReason = declined?.reason?.replace(/^\w+:?\s*/, '') ?? ''
  // the customer sees only money that is on its way or has arrived; one that failed is Creed's to solve
  const back = (money?.refunds ?? []).filter((r) => !['failed', 'rejected'].includes(r.status))
  const completedAt = history.find((h) => h.to_status === 'COMPLETED')?.created_at ?? null
  // the time to report a problem ends at midnight, Nigeria time, on the day the order was completed
  const reportUntil = completedAt ? reportWindowEnd(completedAt) : null
  const canReport = !unpaid && order.status !== 'CANCELLED'
  // eslint-disable-next-line react-hooks/purity -- a server page reads the clock once per request
  const reportOpen = !reportUntil || reportUntil.getTime() > Date.now()
  const label = (c: string) => ORDER_STATES.find((s) => s.code === c)?.label ?? c

  return (
    <div>
      {!ended && (
        <AutoRefresh
          page="order"
          id={order.id}
          stamp={stamp}
          everySeconds={arrived || collecting ? 5 : 15}
        />
      )}
      <Link
        href="/orders"
        className="touch-target -ml-2 inline-flex items-center gap-1 rounded-xl px-2 font-bold text-brand-700 hover:bg-brand-50"
      >
        <Icon name="chevron-left" size={20} /> My orders
      </Link>

      <header className="mt-2">
        {stage.mood === 'done' && (
          <SignatureArt className="mb-2 h-14 w-48 text-leaf-600 sm:h-16 sm:w-56" />
        )}
        <h1 className="max-w-3xl text-[1.85rem] font-bold leading-[1.1] sm:text-[2.6rem]">
          {stage.title}
        </h1>
        <p className="mt-2 max-w-2xl text-lg text-muted">
          {/* "You were not charged" is only true when nobody went to Paystack for it */}
          {tried === 'open' ? 'The time to pay was over.' : stage.text}
        </p>
      </header>
      {stage.mood !== 'off' && (
        <OrderTrail stage={stage} fulfilment={order.fulfilment} className="mt-7 max-w-2xl" />
      )}

      <div className="mt-8 grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] lg:gap-10">
        <div className="min-w-0 space-y-6">
          {declined && (
            <p
              data-testid="declined"
              className="rounded-[1.35rem] bg-warning-50 px-5 py-4 text-warning-700"
            >
              <b>
                {byCreed
                  ? 'We had to stop this order.'
                  : `${order.vendor_name} could not take this order.`}
              </b>
              {declineReason && (
                <>
                  {' '}
                  {byCreed ? 'The reason:' : 'They said:'} “{declineReason}”
                </>
              )}
            </p>
          )}
          {back.map((r) => (
            <p
              key={r.id}
              className="flex items-center gap-4 rounded-[1.35rem] bg-leaf-50 px-5 py-4 text-leaf-700"
            >
              <Icon name="refund" size={26} className="shrink-0" />
              <span>
                <b>
                  {formatNaira(r.amount_kobo)}{' '}
                  {r.status === 'succeeded' ? 'went back to you.' : 'is on its way back to you.'}
                </b>{' '}
                Banks can take a few working days to show it on the card or account you paid with.
              </span>
            </p>
          ))}

          {/* the order ended, and the money may have come too late or may still come */}
          {tried === 'open' && (
            <Panel id="paid-after-all" title="Did you pay for this order?">
              <p className="mb-4 text-muted">
                We did not see your money before the time was over. If it left your account, ask
                here and we look at once.
              </p>
              <CheckPayment orderId={order.id} />
            </Panel>
          )}
          {tried === 'too_late' && !declined && back.length === 0 && (
            <p className="rounded-[1.35rem] bg-warning-50 px-5 py-4 text-warning-700">
              <b>Your money came after this order had ended.</b> We have been told and will send it
              back to you.
            </p>
          )}

          {part && !unpaid && !paid && !ended && (
            <p className="rounded-[1.35rem] bg-leaf-50 px-5 py-4 text-leaf-700">
              <b>You paid {formatNaira(part)} first.</b> The other{' '}
              {formatNaira(order.total_kobo - part)} is paid when your order reaches you.
            </p>
          )}

          {payNow && (
            <Panel
              id="pay"
              title={
                unpaid ? 'Pay for your order' : feeDue ? 'Pay the delivery fee' : 'Pay, then sign'
              }
              loud
            >
              {paying && <StillOnItsWay />}
              <p className="mb-4 text-muted">
                {unpaid ? (
                  <>
                    {order.expires_at && (
                      <>We keep it for you until {lagosTime(order.expires_at)}. </>
                    )}
                    You pay {formatNaira(dueKobo)} plus the payment charge of {formatNaira(charge)}.
                    {part ? ` The other ${formatNaira(order.total_kobo - part)} comes later.` : ''}
                  </>
                ) : feeDue ? (
                  <>
                    {order.status === 'PICKUP_AWAITING_HANDOVER'
                      ? 'The shop is bringing your order.'
                      : 'Your delivery is with the rider.'}{' '}
                    Pay the delivery fee of {formatNaira(dueKobo)} plus the payment charge of{' '}
                    {formatNaira(charge)} now: your things set off once it is in. You pay for them
                    when they reach you.
                  </>
                ) : (
                  <>
                    Check your things first. Then pay {formatNaira(dueKobo)} plus the payment charge
                    of {formatNaira(charge)}, here on your phone.
                  </>
                )}
              </p>
              <PayButtons orderId={order.id} sum={dueKobo + charge} />
              {unpaid && (pay?.unpaid_siblings ?? 0) > 1 && pay?.checkout_id && (
                <p className="mt-4">
                  You have {pay.unpaid_siblings} orders to pay.{' '}
                  <Link
                    className="font-bold text-brand-700 underline"
                    href={`/checkout/placed/${pay.checkout_id}`}
                  >
                    Pay them together
                  </Link>
                </p>
              )}
              {unpaid && (
                <div className="mt-4 border-t border-line pt-4">
                  <ConfirmAction
                    action={cancelOrderAction}
                    fields={{ orderId: order.id }}
                    label="Cancel this order"
                    title="Cancel this order?"
                    description="Nothing was paid, so nothing has to be sent back."
                    confirmLabel="Cancel the order"
                    variant="ghost"
                    danger
                  />
                </div>
              )}
            </Panel>
          )}

          {arrived && !payNow && (
            <Panel id="handover" title="Check, then sign" loud>
              <p className="mb-4 text-muted">
                Open the parcel first. When you confirm, the delivery is over.
              </p>
              {rider && (
                <div className="mb-4">
                  <WhoBringsIt rider={rider} orderId={order.id} />
                </div>
              )}
              <HandoverChoice
                sign={
                  <p>
                    Sign with your finger on the rider’s phone. It has to look like the signature
                    you saved, so nobody else can take your order.
                  </p>
                }
              >
                <CustomerDeliveryQr orderId={order.id} />
              </HandoverChoice>
              <p className="mt-4 border-t border-line pt-4">
                Something missing or wrong? Do not sign.{' '}
                <Link
                  className="font-bold text-brand-700 underline"
                  href={`/orders/${order.id}/help`}
                >
                  Tell us first
                </Link>
              </p>
            </Panel>
          )}

          {collecting && !payNow && (
            <Panel
              id="pickup"
              title={delivery ? 'Take it with your code' : 'Collect it with your code'}
              loud
            >
              {pickup && (
                <div className="mb-4">
                  <p className="text-muted">
                    {delivery ? 'Show this code when it gets to you' : 'Give this code to the shop'}
                  </p>
                  <Code code={pickup.code} />
                </div>
              )}
              <HandoverChoice
                sign={
                  <p>
                    Check your things, then sign with your finger on the shop’s phone. It has to
                    look like the signature you saved.
                  </p>
                }
              >
                <div className="space-y-4">
                  <CustomerScanButton label="Scan the shop’s code" />
                  {pickup ? (
                    <div className="rounded-[1.35rem] bg-brand-50 p-5 text-center">
                      <p className="mb-3 font-bold">Or let the shop scan yours</p>
                      <QrImage
                        value={`${PICKUP_ORDER_QR_PREFIX}${order.id}.${pickup.code}`}
                        label="Your code, for the shop to scan"
                      />
                    </div>
                  ) : (
                    <p className="text-muted">
                      Your own code cannot be shown right now. The shop’s code works too.
                    </p>
                  )}
                </div>
              </HandoverChoice>
            </Panel>
          )}

          {!(delivery && (rider || shopBrings || RIDING.includes(order.status))) && !unpaid && (
            <ParcelPhotos orderId={order.id} />
          )}
          {delivery && (rider || shopBrings || RIDING.includes(order.status)) && (
            <Panel id="tracking" title={shopBrings ? 'The shop is bringing it' : 'Your rider'}>
              <div className="space-y-4">
                {rider && (!arrived || payNow) && <WhoBringsIt rider={rider} orderId={order.id} />}
                {RIDING.includes(order.status) && (
                  <>
                    <OrderTracking arrived={arrived} orderId={order.id} mapKey={mapKey} />
                    {to?.follow && <ShareLocation orderId={order.id} />}
                  </>
                )}
                {shopBrings && (
                  <OrderTracking
                    shop={order.vendor_name}
                    arrived={false}
                    orderId={order.id}
                    mapKey={mapKey}
                  />
                )}
                <DeliveryCalls orderId={order.id} />
                <ParcelPhotos orderId={order.id} />
              </div>
            </Panel>
          )}

          {!delivery && BEFORE_HANDOVER.includes(order.status) && (
            <Panel title="Where to collect it">
              <PickupShopMap orderId={order.id} mapKey={mapKey} />
            </Panel>
          )}

          {review?.can_review && (
            <Panel title="How was it?" loud>
              <ReviewForm orderId={order.id} shop={order.vendor_name} />
            </Panel>
          )}
          {review?.review && (
            <Panel title="Your review">
              <p
                className="flex gap-1 text-star"
                role="img"
                aria-label={`${review.review.rating} out of 5`}
              >
                {[1, 2, 3, 4, 5].map((n) => (
                  <Icon
                    key={n}
                    name="star"
                    size={24}
                    strokeWidth={1.4}
                    fill={n <= review.review!.rating ? 'currentColor' : 'none'}
                  />
                ))}
              </p>
              {review.review.comment && <p className="mt-2">{review.review.comment}</p>}
            </Panel>
          )}

          <Panel title={items.length === 1 ? 'What you ordered' : `${items.length} things in it`}>
            <ul className="divide-y divide-line">
              {items.map((i) => (
                <li key={i.id} className="flex items-center gap-4 py-3 first:pt-0 last:pb-0">
                  <span className="size-16 shrink-0 overflow-hidden rounded-2xl bg-neutral-100">
                    <ProductImage
                      id={i.product_id ?? ''}
                      photo={i.product_id ? photo.get(i.product_id) : null}
                      sizes="64px"
                    />
                  </span>
                  <span className="min-w-0 flex-1">
                    <b className="block leading-snug">
                      {photo.has(i.product_id ?? '') ? (
                        <Link className="hover:underline" href={`/products/${i.product_id}`}>
                          {i.product_name}
                        </Link>
                      ) : (
                        i.product_name
                      )}
                    </b>
                    <span className="block text-sm text-muted">
                      {i.quantity > 1 && `${i.quantity} × ${formatNaira(i.unit_price_kobo)}`}
                      {i.quantity > 1 && i.options.length > 0 && ', '}
                      {i.options.map((o) => o.name).join(', ')}
                    </span>
                  </span>
                  <span className="nums shrink-0 font-semibold">
                    {formatNaira(i.line_total_kobo)}
                  </span>
                </li>
              ))}
            </ul>
          </Panel>
        </div>

        <div className="min-w-0 space-y-6">
          <Bill
            title={paid || !(unpaid || owes) ? 'What you paid' : 'Your bill'}
            lines={orderBill(order, items, unpaid || owes ? charge : 0)}
            total={[
              {
                label: unpaid || owes ? (owes ? 'You pay when you get it' : 'You pay') : 'Total',
                kobo: order.total_kobo + (unpaid || owes ? charge : 0),
              },
            ]}
          />
          {(paid || (!unpaid && order.status !== 'CANCELLED')) && (
            <a
              href={`/orders/${order.id}/receipt`}
              className="touch-target flex items-center justify-center gap-2 rounded-[var(--radius-control)] font-bold text-brand-700 hover:bg-brand-50"
            >
              <Icon name="receipt" size={20} /> Download the receipt
            </a>
          )}

          <dl className="space-y-4 rounded-[1.5rem] border border-line p-5 sm:p-6">
            <div>
              <dt className="text-sm text-muted">Shop</dt>
              <dd className="font-bold">
                {shop ? (
                  <Link className="hover:underline" href={`/vendors/${shop}`}>
                    {order.vendor_name}
                  </Link>
                ) : (
                  order.vendor_name
                )}
              </dd>
            </div>
            {delivery ? (
              <div>
                <dt className="text-sm text-muted">Goes to</dt>
                <dd>
                  <b className="block">
                    {to ? inOneLine(to.street, to.spot, to.area) : order.delivery_point_label}
                  </b>
                  {to?.landmark && <span className="block text-muted">{to.landmark}</span>}
                  {to?.receiver_name && (
                    <span className="block text-muted">For {to.receiver_name}</span>
                  )}
                  {to?.note && (
                    <span className="block text-muted">Note for the rider: “{to.note}”</span>
                  )}
                </dd>
              </div>
            ) : (
              <div>
                <dt className="text-sm text-muted">Collect from</dt>
                <dd className="font-bold">{order.pickup_location_snapshot ?? order.vendor_name}</dd>
              </div>
            )}
            <div>
              <dt className="text-sm text-muted">Order number</dt>
              <dd className="font-bold">{order.order_number}</dd>
            </div>
          </dl>

          <div className="space-y-3">
            {ended && (
              <ActionForm
                action={orderAgainAction}
                submitLabel="Order it again"
                pendingLabel="Filling your cart…"
                size="lg"
              >
                <input type="hidden" name="orderId" value={order.id} />
              </ActionForm>
            )}
            {canReport && reportOpen && (
              <div data-testid="payment-window">
                <ButtonLink
                  href={`/orders/${order.id}/help`}
                  variant="secondary"
                  size="lg"
                  className="w-full"
                >
                  <Icon name="help" size={20} /> Something is wrong
                </ButtonLink>
                <p className="mt-2 text-center text-sm text-muted">
                  {reportUntil
                    ? `Tell us before ${lagosDateTime(reportUntil)}. After that the shop is paid.`
                    : 'After you sign, you have until midnight to report a problem.'}
                </p>
              </div>
            )}
          </div>

          <details className="rounded-[1.5rem] border border-line px-5 py-4 sm:px-6">
            <summary className="cursor-pointer font-bold">Every step so far</summary>
            <ol className="mt-3 space-y-3">
              {history.map((h) => (
                <li key={h.id} className="flex justify-between gap-4">
                  <span>
                    {h.to_status === 'PAID' && h.reason === 'pay_on_delivery'
                      ? 'Order placed'
                      : label(h.to_status)}
                  </span>
                  <time dateTime={h.created_at} className="shrink-0 text-sm text-muted">
                    {lagosDateTime(h.created_at)}
                  </time>
                </li>
              ))}
            </ol>
          </details>
        </div>
      </div>
    </div>
  )
}
