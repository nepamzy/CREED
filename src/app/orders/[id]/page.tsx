import { reportWindowEnd, lagosDateTime, lagosTime } from '@/lib/time'
import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { AutoRefresh } from '@/components/domain/auto-refresh'
import { OrderStatusPill, ORDER_STATES } from '@/components/domain/order-status'
import { OrderTracking } from '@/components/domain/order-tracking'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button, ButtonLink } from '@/components/ui/button'
import { Card, PageHeader } from '@/components/ui/card'
import { Money } from '@/components/ui/money'
import { LocationNotice } from '@/components/domain/location-notice'
import { Timeline } from '@/components/ui/timeline'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { ReviewForm } from '@/components/domain/engagement-forms'
import { myOrderReview } from '@/server/modules/engagement/queries'
import { ActionForm } from '@/components/forms/action-form'
import { CustomerScanButton } from '@/components/domain/customer-scan-button'
import { QrImage } from '@/components/domain/qr-image'
import { PICKUP_ORDER_QR_PREFIX } from '@/components/domain/qr-scan-button'
import { HandoverChoice } from '@/components/domain/handover-choice'
import { PickupShopMap } from '@/components/domain/pickup-shop-map'
import { CustomerDeliveryQr } from '@/components/domain/customer-delivery-qr'
import { mockPaymentsAllowed, paystackConfig, paystackIsLive } from '@/lib/env'
import { cancelOrderAction, mockPayAction } from '@/server/modules/cart-and-checkout/actions'
import { confirmPaymentAction, payWithPaystackAction } from '@/server/modules/payments/actions'
import type { PaymentView } from '@/server/modules/payments/pay-on-delivery'
import {
  getOrder,
  getPickupCode,
  listPaymentTransactions,
} from '@/server/modules/orders-and-state-machine/queries'

export const metadata: Metadata = { title: 'Order' }

/** True while the moment is still ahead of the server clock. */
const hoursUntil = (d: Date) => Math.max(0, Math.ceil((d.getTime() - Date.now()) / 3_600_000))
const isInFuture = (d: Date | null) => d !== null && d.getTime() > Date.now()

export default async function OrderPage({ params }: { params: Promise<{ id: string }> }) {
  const found = await getOrder((await params).id)
  if (!found) notFound()
  const { order, items, history, payments } = found
  const unpaid = order.status === 'PENDING_PAYMENT'
  // a shop that declined a paid order: show its reason
  const declined =
    order.status === 'CANCELLED'
      ? [...history]
          .reverse()
          .find((h) => h.to_status === 'CANCELLED' && h.reason?.startsWith('vendor_rejected'))
      : undefined
  const declineReason = declined?.reason?.replace(/^vendor_rejected:?\s*/, '') ?? ''
  const paystack = paystackConfig() !== null
  const pickup = order.status === 'PICKUP_AWAITING_HANDOVER' ? await getPickupCode(order.id) : null
  const txns = await listPaymentTransactions(order.id)
  const review = ['COMPLETED', 'PARTIALLY_REFUNDED'].includes(order.status)
    ? await myOrderReview(order.id)
    : null
  // an order that is paid when it is received: is it paid yet, and is this the moment to pay?
  const pv = (
    await (await createSupabaseServerClient()).rpc('order_payment_view', { p_order: order.id })
  ).data as PaymentView
  const payAtDoor = pv?.pay_at_door === true
  const mustPayNow = payAtDoor && !pv?.paid && pv?.can_pay_now === true
  const completedAt = history.find((h) => h.to_status === 'COMPLETED')?.created_at ?? null
  // the window to report a problem closes at midnight (Nigeria time) on the day the order was completed
  const windowEnds = completedAt ? reportWindowEnd(completedAt) : null
  const hoursLeft = windowEnds ? hoursUntil(windowEnds) : null
  const windowOpen = isInFuture(windowEnds)
  const beforeCompletion =
    !completedAt && !['PENDING_PAYMENT', 'CANCELLED', 'REFUNDED'].includes(order.status)
  const hasReceipt = !['PENDING_PAYMENT', 'CANCELLED'].includes(order.status)
  const arrivedForHandover =
    order.fulfilment === 'delivery' &&
    ['ARRIVAL_DETECTED', 'AWAITING_RECIPIENT_PROOF'].includes(order.status)
  const waitingForHandover = arrivedForHandover || order.status === 'PICKUP_AWAITING_HANDOVER'
  const onTheWay =
    order.fulfilment === 'delivery' &&
    ['RIDER_ASSIGNED', 'PICKED_UP_BY_RIDER', 'EN_ROUTE', 'ARRIVAL_DETECTED'].includes(order.status)
  // where each step of the timeline takes the customer, when that place is on this page right now
  const placeFor = (status: string): string | undefined => {
    if (status === 'PENDING_PAYMENT' && unpaid) return '#pay'
    if (status === 'PICKUP_AWAITING_HANDOVER' && order.status === status) return '#pickup'
    if (['ARRIVAL_DETECTED', 'AWAITING_RECIPIENT_PROOF'].includes(status) && arrivedForHandover)
      return '#handover'
    if (['RIDER_ASSIGNED', 'PICKED_UP_BY_RIDER', 'EN_ROUTE'].includes(status) && onTheWay)
      return '#tracking'
    return undefined
  }
  const next: { text: string; href?: string; action?: string } | null = unpaid
    ? { text: 'Pay for your order to place it.', href: '#pay', action: 'Go to payment' }
    : mustPayNow
      ? {
          text: 'Pay for your order now, then confirm that you received it.',
          href: '#pay-at-door',
          action: 'Pay now',
        }
      : order.status === 'PICKUP_AWAITING_HANDOVER'
        ? {
            text: 'Your order is ready to collect. At the shop, sign on the shop’s phone, or use a QR code: scan the shop’s code or show your own.',
            href: '#pickup',
            action: 'Open my pickup QR code',
          }
        : arrivedForHandover
          ? {
              text: 'Your rider is here. Sign on the rider’s phone, or use a QR code: scan the rider’s code or show your own.',
              href: '#handover',
              action: 'Open the hand-over',
            }
          : onTheWay
            ? { text: 'Your rider is on the move.', href: '#tracking', action: 'Watch on the map' }
            : ['PAID', 'VENDOR_REVIEW', 'ACCEPTED', 'PREPARING'].includes(order.status)
              ? {
                  text: payAtDoor
                    ? 'The shop is preparing your order. You pay when you receive it.'
                    : 'The shop is preparing your order. Nothing to do yet.',
                }
              : ['READY', 'AWAITING_RIDER'].includes(order.status)
                ? {
                    text:
                      order.fulfilment === 'delivery'
                        ? 'Your order is ready. We are finding a rider.'
                        : 'Your order is ready.',
                  }
                : null
  const label = (c: string) => ORDER_STATES.find((s) => s.code === c)?.label ?? c
  const settled = ['COMPLETED', 'CANCELLED', 'REFUNDED', 'PARTIALLY_REFUNDED'].includes(
    order.status,
  )
  return (
    <>
      {!settled && order.fulfilment === 'delivery' && (
        <LocationNotice
          id="customer"
          text="We are using your location until your order is complete, so your rider can find you."
        />
      )}
      {!settled && <AutoRefresh everySeconds={waitingForHandover ? 4 : 15} />}
      <PageHeader
        title={order.order_number}
        subtitle={`${order.vendor_name} · ${order.fulfilment === 'delivery' ? 'Delivery' : 'Pickup'}`}
        actions={<OrderStatusPill code={order.status} atDoor={payAtDoor && !pv?.paid} />}
        breadcrumbs={[
          { label: 'Home', href: '/' },
          { label: 'Orders', href: '/orders' },
          { label: order.order_number },
        ]}
      />
      <Alert tone="info" className="mb-5">
        {ORDER_STATES.find((s) => s.code === order.status)?.meaning}
      </Alert>
      {next && (
        <Card className="mb-5 space-y-2 border-2 border-plum-900" data-testid="next-step">
          <h2 className="text-lg font-extrabold text-plum-900">What to do now</h2>
          <p>{next.text}</p>
          {next.href && next.action && (
            <ButtonLink href={next.href} variant="fresh">
              {next.action}
            </ButtonLink>
          )}
        </Card>
      )}

      {declined && (
        <div data-testid="declined">
          <Alert tone="warning" className="mb-5" title="The shop declined this order">
            {declineReason && <>Reason: “{declineReason}”. </>}
          </Alert>
        </div>
      )}

      {(beforeCompletion || windowEnds) && (
        <div data-testid="payment-window">
          <Alert
            plain
            tone={windowOpen ? 'warning' : 'info'}
            className="mb-5"
            title="Report a problem on the day you receive your order"
          >
            {beforeCompletion && (
              <>
                You can report a problem until midnight (Nigeria time) on the day your order is
                completed.
              </>
            )}
            {windowEnds && windowOpen && (
              <>
                Something wrong with your order? You can report it until{' '}
                {lagosDateTime(windowEnds.toISOString())} (about {hoursLeft}{' '}
                {hoursLeft === 1 ? 'hour' : 'hours'} left).{' '}
                <Link className="font-semibold underline" href={`/orders/${order.id}/help`}>
                  Report a problem
                </Link>
              </>
            )}
            {windowEnds && !windowOpen && (
              <>
                The window to report a problem ended at midnight on the day your order was completed
                and the payment has been released to the shop.
              </>
            )}
          </Alert>
        </div>
      )}

      {payAtDoor && !pv?.paid && order.status !== 'CANCELLED' && (
        <Card
          id="pay-at-door"
          className="mb-5 scroll-mt-20 space-y-3 border-2 border-cuke-400 bg-accent-50/50"
        >
          <h2 className="text-lg font-extrabold text-plum-900">
            {mustPayNow ? 'Pay for your order' : 'You pay when you receive it'}
          </h2>
          <dl className="space-y-1">
            <div className="flex justify-between">
              <dt>Order</dt>
              <dd>
                <Money kobo={order.total_kobo} />
              </dd>
            </div>
            <div className="flex justify-between">
              <dt>Paystack charge</dt>
              <dd>
                <Money kobo={pv?.charge_kobo ?? 0} />
              </dd>
            </div>
            <div className="flex justify-between font-bold text-plum-900">
              <dt>Total to pay</dt>
              <dd>
                <Money kobo={order.total_kobo + (pv?.charge_kobo ?? 0)} />
              </dd>
            </div>
          </dl>
          {mustPayNow ? (
            <>
              <p className="text-sm text-muted">
                Check your order first. Then pay with Paystack on this phone. When the payment shows
                as received, confirm the hand-over. You cannot take the order before it is paid.
              </p>
              {paystack ? (
                <ActionForm
                  action={payWithPaystackAction}
                  submitLabel={
                    paystackIsLive() ? 'Pay with Paystack' : 'Pay with Paystack (test mode)'
                  }
                  pendingLabel="Opening payment…"
                >
                  <input type="hidden" name="orderId" value={order.id} />
                </ActionForm>
              ) : (
                <p className="font-medium text-warning-700">Online payment is not open yet.</p>
              )}
              {paystack && (
                <div className="space-y-1 border-t border-line pt-3">
                  <p className="text-sm text-muted">Already paid? Press the button below.</p>
                  <ActionForm
                    action={confirmPaymentAction}
                    submitLabel="Confirm my payment"
                    pendingLabel="Checking…"
                  >
                    <input type="hidden" name="orderId" value={order.id} />
                  </ActionForm>
                </div>
              )}
            </>
          ) : (
            <p className="text-sm text-muted">
              Nothing to pay yet. When your order is with you, a Pay button appears here. The order
              is only handed over after the payment is received.
            </p>
          )}
        </Card>
      )}

      {unpaid && (
        <Card
          id="pay"
          className="mb-5 scroll-mt-20 space-y-3 border-2 border-cuke-400 bg-accent-50/50"
        >
          <h2 className="text-lg font-extrabold text-plum-900">Payment needed</h2>
          <dl className="space-y-1">
            <div className="flex justify-between">
              <dt>Order</dt>
              <dd>
                <Money kobo={order.total_kobo} />
              </dd>
            </div>
            <div className="flex justify-between">
              <dt>Paystack charge</dt>
              <dd>
                <Money kobo={pv?.charge_kobo ?? 0} />
              </dd>
            </div>
            <div className="flex justify-between font-bold text-plum-900">
              <dt>Total to pay</dt>
              <dd>
                <Money kobo={order.total_kobo + (pv?.charge_kobo ?? 0)} />
              </dd>
            </div>
          </dl>
          {order.expires_at && (
            <p className="text-sm text-muted">Hold ends {lagosTime(order.expires_at)}</p>
          )}
          {(pv?.unpaid_siblings ?? 0) > 1 && pv?.checkout_id && (
            <p className="text-sm">
              You have {pv.unpaid_siblings} unpaid orders from this checkout.{' '}
              <Link className="font-semibold underline" href={`/checkout/placed/${pv.checkout_id}`}>
                Pay for all of them together
              </Link>
            </p>
          )}
          <p className="text-sm text-muted">
            You can report a problem until midnight (Nigeria time) on the day your order is
            completed.
          </p>
          <div className="flex flex-wrap gap-3">
            {paystack && (
              <ActionForm
                action={payWithPaystackAction}
                submitLabel={
                  paystackIsLive() ? 'Pay with Paystack' : 'Pay with Paystack (test mode)'
                }
                pendingLabel="Opening payment…"
              >
                <input type="hidden" name="orderId" value={order.id} />
              </ActionForm>
            )}
            {paystack && (
              <ActionForm
                action={confirmPaymentAction}
                submitLabel="I have paid: confirm my payment"
                pendingLabel="Checking…"
              >
                <input type="hidden" name="orderId" value={order.id} />
              </ActionForm>
            )}
            {mockPaymentsAllowed() ? (
              <form action={mockPayAction}>
                <input type="hidden" name="orderId" value={order.id} />
                <Button type="submit">Pay (test only, no real money)</Button>
              </form>
            ) : (
              !paystack && (
                <p className="font-medium text-warning-700">Online payment is not open yet.</p>
              )
            )}
            <form action={cancelOrderAction}>
              <input type="hidden" name="orderId" value={order.id} />
              <Button type="submit" variant="secondary">
                Cancel order
              </Button>
            </form>
          </div>
          {mockPaymentsAllowed() && (
            <p className="text-xs text-muted">
              <Badge tone="warning">Test mode</Badge> This is a rehearsal. Real card payment arrives
              in a later release.
            </p>
          )}
        </Card>
      )}

      {order.fulfilment === 'delivery' && (
        <Card className="mb-5 space-y-1">
          <h2 className="text-lg font-extrabold text-plum-900">Delivery fee</h2>
          <p>The delivery fee is already part of your payment. There is nothing to pay your rider.</p>
        </Card>
      )}

      {order.fulfilment === 'pickup' &&
        [
          'PAID',
          'VENDOR_REVIEW',
          'ACCEPTED',
          'PREPARING',
          'READY',
          'PICKUP_AWAITING_HANDOVER',
        ].includes(order.status) && (
          <Card id="shop-map" className="mb-5 scroll-mt-20 space-y-2">
            <h2 className="text-lg font-extrabold text-plum-900">Where to collect</h2>
            <PickupShopMap orderId={order.id} mapKey={process.env.ARCGIS_API_KEY ?? null} />
          </Card>
        )}

      {order.status === 'PICKUP_AWAITING_HANDOVER' && (
        <Card id="pickup" className="mb-5 scroll-mt-20 space-y-3 border-brand-700">
          <h2 className="text-lg font-extrabold text-plum-900">Collect your order</h2>
          <HandoverChoice
            sign={
              <div className="space-y-2">
                <p>
                  Tell the shop you will sign. Give them your pickup code, then sign on the shop’s
                  phone. It must look like the signature you saved when you joined.
                </p>
                {pickup && (
                  <p
                    className="text-3xl font-bold tracking-widest"
                    aria-label={`Pickup code ${pickup.code.split('').join(' ')}`}
                  >
                    {pickup.code}
                  </p>
                )}
              </div>
            }
          >
            <p className="text-sm text-muted">
              Scan the QR code the shop shows you, or let the shop scan your QR code below.
            </p>
            <CustomerScanButton label="Scan the shop’s QR code" />
            {pickup ? (
              <>
                <p className="font-semibold">Your pickup code</p>
                <p
                  className="text-3xl font-bold tracking-widest"
                  aria-label={`Pickup code ${pickup.code.split('').join(' ')}`}
                >
                  {pickup.code}
                </p>
                <QrImage
                  value={`${PICKUP_ORDER_QR_PREFIX}${order.id}.${pickup.code}`}
                  label="QR code for the shop to scan when you collect your order"
                />
                <p className="text-sm text-muted">
                  Let the shop scan this QR code, or read the code out to them. Do not share it with
                  anyone else.
                </p>
              </>
            ) : (
              <p className="text-sm text-muted">
                Your own pickup code is not available right now. You can still scan the shop’s QR
                code, or contact support.
              </p>
            )}
          </HandoverChoice>
        </Card>
      )}

      {order.fulfilment === 'delivery' &&
        ['RIDER_ASSIGNED', 'PICKED_UP_BY_RIDER', 'EN_ROUTE', 'ARRIVAL_DETECTED'].includes(
          order.status,
        ) && (
          <Card id="tracking" className="mb-5 scroll-mt-20 space-y-2">
            <h2 className="text-lg font-extrabold text-plum-900">Delivery tracking</h2>
            <OrderTracking orderId={order.id} mapKey={process.env.ARCGIS_API_KEY ?? null} />
          </Card>
        )}

      {order.fulfilment === 'delivery' &&
        ['ARRIVAL_DETECTED', 'AWAITING_RECIPIENT_PROOF'].includes(order.status) && (
          <Card id="handover" className="mb-5 scroll-mt-20 border-brand-700">
            <h2 className="text-lg font-extrabold text-plum-900">Your rider has arrived</h2>
            <p className="mb-3 mt-1">Check that you have everything, then confirm.</p>
            <HandoverChoice
              sign={
                <p>
                  Tell the rider you will sign. Sign on the rider’s phone; it must look like the
                  signature you saved when you joined. The rider signs after you.
                </p>
              }
            >
              <p>
                Scan the code your rider shows you with this phone, or show your own code and let
                the rider scan it.
              </p>
              <CustomerDeliveryQr orderId={order.id} />
            </HandoverChoice>
            <p className="mt-2 text-sm">
              Something missing or wrong? Do not confirm.{' '}
              <a
                className="font-semibold text-brand-700 underline"
                href={`/orders/${order.id}/help`}
              >
                Get help from support
              </a>
              .
            </p>
          </Card>
        )}

      {review?.can_review && (
        <Card className="mb-5 space-y-2">
          <h2 className="text-lg font-extrabold text-plum-900">Review this order</h2>
          <ReviewForm orderId={order.id} />
        </Card>
      )}
      {review?.review && (
        <Card className="mb-5 space-y-1">
          <h2 className="text-lg font-extrabold text-plum-900">Your review</h2>
          <p aria-label={`${review.review.rating} out of 5`}>{'★'.repeat(review.review.rating)}</p>
          {review.review.comment && <p>{review.review.comment}</p>}
        </Card>
      )}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <Card className="space-y-3">
          <h2 className="text-lg font-extrabold text-plum-900">Items</h2>
          <ul className="space-y-2">
            {items.map((i) => (
              <li key={i.id} className="flex justify-between gap-2">
                <span>
                  {i.quantity} × {i.product_name}
                  {i.options.length > 0 && (
                    <span className="block text-sm text-muted">
                      {i.options.map((o) => o.name).join(', ')}
                    </span>
                  )}
                </span>
                <Money kobo={i.line_total_kobo} />
              </li>
            ))}
          </ul>
          <hr className="border-line" />
          <dl className="space-y-1">
            <div className="flex justify-between">
              <dt>Items</dt>
              <dd>
                <Money kobo={order.items_total_kobo} />
              </dd>
            </div>
            <div className="flex justify-between">
              <dt>
                Delivery
                {order.delivery_fee_collection === 'direct_to_rider' &&
                  ' (paid directly to your rider, not part of the total below)'}
              </dt>
              <dd>
                <Money kobo={order.delivery_fee_kobo} />
              </dd>
            </div>
            {order.platform_fee_kobo > 0 && (
              <div className="flex justify-between">
                <dt>Service fee (charged on earlier orders; no longer applied)</dt>
                <dd>
                  <Money kobo={order.platform_fee_kobo} />
                </dd>
              </div>
            )}
            <div className="flex justify-between text-lg font-bold">
              <dt>
                {order.delivery_fee_collection === 'direct_to_rider'
                  ? 'Total paid online'
                  : 'Total'}
              </dt>
              <dd>
                <Money kobo={order.total_kobo} />
              </dd>
            </div>
          </dl>
          {order.fulfilment === 'delivery' ? (
            <p className="text-sm">
              <strong>Deliver to:</strong> {order.delivery_point_label}
            </p>
          ) : (
            <p className="text-sm">
              <strong>Collect from:</strong> {order.pickup_location_snapshot ?? order.vendor_name}
              {order.prep_minutes_snapshot
                ? ` · ready in about ${order.prep_minutes_snapshot} min`
                : ''}
            </p>
          )}
          {hasReceipt && (
            <p className="text-sm">
              <Link
                className="font-semibold text-brand-700 underline"
                href={`/orders/${order.id}/help`}
              >
                Problem with this order? Report it, or ask to return an item
              </Link>
            </p>
          )}
          {hasReceipt && (
            <p className="text-sm">
              <a
                className="font-semibold text-brand-700 underline"
                href={`/orders/${order.id}/receipt`}
              >
                Download receipt (PDF)
              </a>
            </p>
          )}
          {txns.length > 0 && (
            <p className="text-sm text-muted">
              Card payment: {txns.map((t) => t.status).join(', ')}
            </p>
          )}
          {payments.length > 0 && (
            <p className="text-sm text-muted">
              Payment:{' '}
              {payments
                .map((p) => `${p.provider === 'mock' ? 'Test payment' : p.provider} ${p.status}`)
                .join(', ')}
            </p>
          )}
        </Card>
        <Card>
          <h2 className="mb-3 text-lg font-extrabold text-plum-900">Order timeline</h2>
          <Timeline
            steps={history.map((h, i) => ({
              label:
                h.to_status === 'PAID' && h.reason === 'pay_on_delivery'
                  ? 'Order placed · you pay when you receive it'
                  : label(h.to_status),
              detail: lagosDateTime(h.created_at),
              state: 'done',
              href: i === history.length - 1 ? placeFor(h.to_status) : undefined,
            }))}
          />
        </Card>
      </div>
    </>
  )
}
