import { ParcelPhotos } from '@/components/domain/parcel-photos'
import type { Metadata } from 'next'
import { inOneLine } from '@/lib/place-words'
import Link from '@/components/ui/link'
import { notFound } from 'next/navigation'
import { Phone } from '@/components/admin/application-cards'
import { Facts } from '@/components/admin/facts'
import { MoneyBack } from '@/components/admin/money-back'
import { OrderHold } from '@/components/admin/order-hold'
import { ShopPayouts } from '@/components/admin/shop-payouts'
import {
  AnotherRider,
  FinishOrder,
  RefundAnswer,
  RoadProblem,
  StopOrder,
} from '@/components/admin/order-forms'
import { OrderStatusPill } from '@/components/domain/order-status'
import { Bill } from '@/components/shop/bill'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { ButtonLink } from '@/components/ui/button'
import { Card, PageHeader } from '@/components/ui/card'
import { Section } from '@/components/ui/section'
import { Timeline } from '@/components/ui/timeline'
import { OpenFromAddress } from '@/components/vendor/open-from-address'
import { SettingRow } from '@/components/vendor/setting-row'
import { caseStatus, caseTone, caseType, returnStatus } from '@/lib/case-words'
import { directionsUrl } from '@/lib/directions'
import { formatNaira } from '@/lib/money'
import { orderBill } from '@/lib/order-view'
import { REFUND_WORDS, refundTone, releaseWords, stepWords } from '@/lib/staff-words'
import { lagosDateTime } from '@/lib/time'
import { getOrderHold, getStaffOrder } from '@/server/modules/admin/queries'
import { loadPrincipal } from '@/server/modules/identity-and-access/guard'
import {
  getDestination,
  getHandoverEvidence,
  getOrder,
} from '@/server/modules/orders-and-state-machine/queries'
import { readField } from '@/server/security/field-crypto'

export const metadata: Metadata = { title: 'Order' }

const CAN_STOP = [
  'PENDING_PAYMENT',
  'PAID',
  'VENDOR_REVIEW',
  'ACCEPTED',
  'PREPARING',
  'READY',
  'AWAITING_RIDER',
  'RIDER_ASSIGNED',
  'PICKUP_AWAITING_HANDOVER',
]
const ON_THE_ROAD = [
  'PICKED_UP_BY_RIDER',
  'EN_ROUTE',
  'ARRIVAL_DETECTED',
  'AWAITING_RECIPIENT_PROOF',
]
const CAN_FINISH = [...ON_THE_ROAD, 'DELIVERED', 'PICKUP_AWAITING_HANDOVER', 'DISPUTED']

export default async function AdminOrder({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const [found, more, me] = await Promise.all([getOrder(id), getStaffOrder(id), loadPrincipal()])
  if (!found || !more) notFound()
  const { order, items, history } = found
  const [to, signed] = await Promise.all([
    order.fulfilment === 'delivery' ? getDestination(id) : null,
    getHandoverEvidence(id),
  ])
  const hold = more.money ? await getOrderHold(id) : null
  const admin = me.roles.includes('platform_admin')
  const ops = admin || me.roles.includes('support_agent')
  const { money } = more
  const phone = readField(more.customer.phone_cipher)
  const paid = more.payments
    ? more.payments.some((p) => p.status === 'succeeded')
    : history.some((h) => h.to_status === 'PAID' && h.reason !== 'pay_on_delivery')
  const charged = more.payments?.find((p) => p.status === 'succeeded')?.amount_kobo ?? 0
  const trip = more.trips.find((t) => !t.released_at && !t.completed_at)
  const last = history.at(-1)
  const stopped = history.findLast((h) => h.to_status === 'CANCELLED')
  const openCase = more.cases.find((c) => c.status !== 'closed')
  const where = to
    ? inOneLine(to.street, to.spot, to.landmark, to.area)
    : order.fulfilment === 'delivery'
      ? 'Only support and administrators see where a customer lives.'
      : (more.shop.place ?? 'At the shop')
  const left = new Map(more.items.map((i) => [i.id, i]))
  const canBack = money !== null && money.left_kobo > 0
  return (
    <>
      <OpenFromAddress />
      <PageHeader
        breadcrumbs={[{ label: 'Orders', href: '/admin/orders' }, { label: order.order_number }]}
        title={order.order_number}
        subtitle={`Ordered on ${lagosDateTime(order.created_at)}`}
        actions={
          <OrderStatusPill code={order.status} atDoor={order.payment_timing === 'on_delivery'} />
        }
      />
      {order.status === 'DISPUTED' && (
        <Alert tone="warning" title="This order needs your decision" className="mb-6">
          {openCase ? (
            <>
              Read{' '}
              <Link href={`/admin/cases/${openCase.id}`} className="font-semibold underline">
                report {openCase.case_no}
              </Link>
              . Then send money back, or finish the order if it has arrived after all.
            </>
          ) : (
            'Send money back, or finish the order if it has arrived after all.'
          )}
        </Alert>
      )}
      {stopped && ['CANCELLED', 'REFUND_PENDING', 'REFUNDED'].includes(order.status) && (
        <Alert tone="info" title={stepWords('CANCELLED', stopped.reason).title} className="mb-6">
          {stepWords('CANCELLED', stopped.reason).note ?? 'Nothing more will happen with it.'}
        </Alert>
      )}
      <div className="grid grid-cols-1 gap-x-8 lg:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]">
        <div>
          {admin && (
            <div className="mb-6">
              <ShopPayouts
                vendorId={more.shop.id}
                shop={order.vendor_name}
                orderNumber={order.order_number}
              />
            </div>
          )}
          <Section id="do" title="What you can do">
            <div className="overflow-hidden rounded-[1.35rem] border border-line bg-card">
              {trip?.status === 'accepted' && ops && (
                <SettingRow
                  id="rider"
                  icon="bike"
                  title="Give it to another rider"
                  value={`${trip.rider ?? 'The rider'} has not collected it yet`}
                >
                  <AnotherRider assignmentId={trip.id} />
                </SettingRow>
              )}
              {ON_THE_ROAD.includes(order.status) && ops && (
                <SettingRow
                  id="road"
                  icon="alert"
                  title="A problem on the road"
                  value="The rider has the parcel but cannot finish"
                >
                  <RoadProblem orderId={id} />
                </SettingRow>
              )}
              {CAN_FINISH.includes(order.status) && admin && (
                <SettingRow
                  id="finish"
                  icon="check-circle"
                  title="Finish it without a signature"
                  value="The customer has it, but the phone failed"
                >
                  <FinishOrder orderId={id} />
                </SettingRow>
              )}
              {CAN_STOP.includes(order.status) && ops && (
                <SettingRow
                  id="stop"
                  icon="close"
                  title="Stop the order"
                  value={paid ? 'The customer gets everything back' : 'Nothing has been paid yet'}
                >
                  <StopOrder orderId={id} paid={paid} />
                </SettingRow>
              )}
              {canBack && (
                <SettingRow
                  id="money"
                  icon="refund"
                  title="Send money back"
                  value={`Up to ${formatNaira(money.left_kobo)}`}
                >
                  <MoneyBack
                    key={more.refunds.length}
                    orderId={id}
                    caseId={openCase?.id}
                    leftKobo={money.left_kobo}
                    shop={order.vendor_name}
                    sent={more.refunds.length}
                    items={items.map((i) => ({
                      id: i.id,
                      name: i.product_name,
                      left: left.get(i.id)?.left ?? 0,
                      back_kobo: left.get(i.id)?.back_kobo ?? 0,
                    }))}
                  />
                </SettingRow>
              )}
              {(paid || !['PENDING_PAYMENT', 'CANCELLED'].includes(order.status)) && (
                <SettingRow
                  id="receipt"
                  icon="receipt"
                  title="Receipt"
                  value="The same one the customer has"
                >
                  <ButtonLink href={`/orders/${id}/receipt`} variant="secondary">
                    Open the receipt
                  </ButtonLink>
                </SettingRow>
              )}
            </div>
          </Section>

          <Section id="items" title="Items">
            <ul className="mb-5 overflow-hidden rounded-[1.35rem] border border-line bg-card">
              {items.map((i) => (
                <li
                  key={i.id}
                  className="flex justify-between gap-4 border-line px-4 py-3 not-first:border-t sm:px-5"
                >
                  <span className="min-w-0">
                    <span className="block font-semibold">
                      {i.quantity} × {i.product_name}
                    </span>
                    {i.options.length > 0 && (
                      <span className="block text-sm text-muted">
                        {i.options.map((o) => o.name).join(', ')}
                      </span>
                    )}
                  </span>
                  <span className="nums shrink-0 font-semibold">
                    {formatNaira(i.line_total_kobo)}
                  </span>
                </li>
              ))}
            </ul>
            <Bill
              title="The bill"
              lines={orderBill(order, items, Math.max(charged - order.total_kobo, 0))}
              total={[
                {
                  label: paid
                    ? 'Paid'
                    : order.payment_timing === 'on_delivery'
                      ? 'To pay at the door'
                      : 'To pay',
                  kobo: Math.max(charged, order.total_kobo),
                },
              ]}
            >
              {to?.note && <p className="mt-3">Note for the rider: {to.note}</p>}
            </Bill>
            <div className="mt-5">
              <ParcelPhotos orderId={order.id} />
            </div>
          </Section>

          {(more.refunds.length > 0 || more.cases.length > 0 || more.returns.length > 0) && (
            <Section id="after" title="Reports and refunds">
              <ul className="overflow-hidden rounded-[1.35rem] border border-line bg-card">
                {more.cases.map((c) => (
                  <li key={c.id} className="border-line not-first:border-t">
                    <Link
                      href={`/admin/cases/${c.id}`}
                      className="flex items-center justify-between gap-4 px-4 py-3 hover:bg-surface sm:px-5"
                    >
                      <span>
                        <span className="block font-semibold">{caseType(c.type)}</span>
                        <span className="block text-sm text-muted">
                          Report {c.case_no}, {lagosDateTime(c.at)}
                        </span>
                      </span>
                      <Badge tone={caseTone(c.status)}>{caseStatus(c.status)}</Badge>
                    </Link>
                  </li>
                ))}
                {more.returns.map((r) => (
                  <li key={r.id} className="border-line not-first:border-t">
                    <Link
                      href="/admin/returns"
                      className="flex items-center justify-between gap-4 px-4 py-3 hover:bg-surface sm:px-5"
                    >
                      <span>
                        <span className="block font-semibold">The customer wants to return it</span>
                        <span className="block text-sm text-muted">{r.reason}</span>
                      </span>
                      <Badge tone="info">{returnStatus(r.status)}</Badge>
                    </Link>
                  </li>
                ))}
                {more.refunds.map((r) => (
                  <li
                    key={r.id}
                    className="space-y-3 border-line px-4 py-3 not-first:border-t sm:px-5"
                  >
                    <div className="flex items-start justify-between gap-4">
                      <span className="min-w-0">
                        <span className="nums block font-bold">{formatNaira(r.amount_kobo)}</span>
                        <span className="block text-sm text-muted [overflow-wrap:anywhere]">
                          {r.reason ? `${r.reason.replace(/\.$/, '')}. ` : ''}
                          {r.source === 'auto' ? 'Sent by itself' : (r.by_name ?? 'Creed')},{' '}
                          {lagosDateTime(r.at)}.
                          {r.carried_by === 'creed' ? ' Creed paid for it.' : ''}
                        </span>
                        {r.detail && r.status !== 'succeeded' && (
                          <span className="block text-sm text-muted">Paystack: {r.detail}</span>
                        )}
                      </span>
                      <Badge tone={refundTone(r.status)}>
                        {REFUND_WORDS[r.status] ?? r.status}
                      </Badge>
                    </div>
                    {r.status === 'reconciliation_required' && money !== null && (
                      <RefundAnswer refundId={r.id} />
                    )}
                  </li>
                ))}
              </ul>
            </Section>
          )}

          <Section id="history" title="What happened">
            <Card>
              <Timeline
                steps={history.map((h) => {
                  const w = stepWords(h.to_status, h.reason)
                  return {
                    label: w.title,
                    detail: `${w.note ? `${w.note.replace(/\.$/, '')}. ` : ''}${lagosDateTime(h.created_at)}`,
                    state: h === last ? 'current' : 'done',
                  }
                })}
              />
            </Card>
          </Section>
        </div>

        <div className="space-y-6">
          <Card>
            <h2 className="mb-3 text-lg font-bold">Customer</h2>
            <Facts
              rows={[
                [
                  'Name',
                  admin ? (
                    <Link
                      key="c"
                      href={`/admin/users/${more.customer.id}`}
                      className="text-brand-700 hover:underline"
                    >
                      {more.customer.name ?? more.customer.email}
                    </Link>
                  ) : (
                    (more.customer.name ?? more.customer.email)
                  ),
                ],
                ['Phone', phone && <Phone key="p" n={phone} />],
                ['Email', more.customer.email],
                ['Orders so far', String(more.customer.orders)],
              ]}
            />
          </Card>
          <Card>
            <h2 className="mb-3 text-lg font-bold">
              {order.fulfilment === 'delivery' ? 'Goes to' : 'Collected at the shop'}
            </h2>
            <p className={to || order.fulfilment !== 'delivery' ? 'font-semibold' : 'text-muted'}>
              {where}
            </p>
            {to?.instructions && <p className="text-muted">{to.instructions}</p>}
            {to?.receiver_name && <p className="mt-2">For {to.receiver_name}</p>}
            {to?.receiver_phone && (
              <p className="font-semibold">
                <Phone n={to.receiver_phone} />
              </p>
            )}
            {to?.lat != null && to.lng != null && (
              <a
                href={directionsUrl({ lat: to.lat, lng: to.lng })}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-2 inline-block font-bold text-brand-700 underline underline-offset-4"
              >
                Open the map
              </a>
            )}
          </Card>
          <Card>
            <h2 className="mb-3 text-lg font-bold">Shop</h2>
            <Facts
              rows={[
                [
                  'Name',
                  <Link
                    key="s"
                    href={`/admin/vendors/${more.shop.id}`}
                    className="text-brand-700 hover:underline"
                  >
                    {order.vendor_name}
                  </Link>,
                ],
                ['Phone', more.shop.phone && <Phone key="p" n={more.shop.phone} />],
                ['Where', more.shop.place],
                ['Now', more.shop.open_now ? 'Open' : 'Closed'],
              ]}
            />
          </Card>
          {order.fulfilment === 'delivery' && (
            <Card>
              <h2 className="mb-3 text-lg font-bold">
                {more.trips.length > 1 ? 'Riders' : 'Rider'}
              </h2>
              {more.trips.length === 0 ? (
                <p className="text-muted">
                  {order.delivery_by === 'shop'
                    ? 'The shop sends its own rider.'
                    : 'No rider has it yet.'}
                </p>
              ) : (
                <ul className="space-y-4">
                  {more.trips.map((t) => (
                    <li key={t.id}>
                      <Facts
                        rows={[
                          [
                            'Name',
                            <Link
                              key="r"
                              href={`/admin/riders/${t.rider_id}`}
                              className="text-brand-700 hover:underline"
                            >
                              {t.rider ?? 'A rider'}
                            </Link>,
                          ],
                          ['Phone', t.phone && <Phone key="p" n={t.phone} />],
                          ['Took it', lagosDateTime(t.accepted_at)],
                          ['Collected it', t.picked_up_at && lagosDateTime(t.picked_up_at)],
                          ['Arrived', t.arrived_at && lagosDateTime(t.arrived_at)],
                          ['Handed over', t.completed_at && lagosDateTime(t.completed_at)],
                          [
                            'Not any more',
                            t.released_at &&
                              `${releaseWords(t.why)}, ${lagosDateTime(t.released_at)}`,
                          ],
                        ]}
                      />
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          )}
          {signed && (
            <Card>
              <h2 className="mb-3 text-lg font-bold">
                {signed.capture_method === 'qr' ? 'Confirmed by' : 'Signed by'}{' '}
                {signed.recipient_name}
              </h2>
              {signed.signature_png ? (
                // eslint-disable-next-line @next/next/no-img-element -- a small picture kept in the database
                <img
                  src={`data:image/png;base64,${Buffer.from(signed.signature_png.replace(/^\\x/, ''), 'hex').toString('base64')}`}
                  alt={`Signature of ${signed.recipient_name}`}
                  className="max-h-32 w-full rounded-[1.1rem] border border-line bg-white object-contain p-2"
                />
              ) : (
                <p className="text-muted">
                  {signed.capture_method === 'qr'
                    ? 'The code on the phone was scanned.'
                    : `Typed: ${signed.typed_text ?? signed.recipient_name}`}
                </p>
              )}
              <p className="mt-2 text-sm text-muted">{lagosDateTime(signed.completed_at)}</p>
            </Card>
          )}
          {hold && <OrderHold orderId={order.id} shop={order.vendor_name} state={hold} />}
          {money && (
            <Card>
              <h2 className="mb-3 text-lg font-bold">Who gets what</h2>
              <Facts
                rows={[
                  [
                    order.vendor_name,
                    money.shop_gets_kobo !== null && formatNaira(money.shop_gets_kobo),
                  ],
                  ['Rider', money.rider_gets_kobo !== null && formatNaira(money.rider_gets_kobo)],
                  [
                    'Creed, from the sale',
                    money.commission_kobo !== null && formatNaira(money.commission_kobo),
                  ],
                  [
                    'Creed, from the delivery',
                    money.rider_gets_kobo !== null &&
                      money.delivery_cost_kobo !== null &&
                      formatNaira(Math.max(money.delivery_cost_kobo - money.rider_gets_kobo, 0)),
                  ],
                ]}
              />
              {more.payments && more.payments.length > 0 && (
                <ul className="mt-4 space-y-2 border-t border-line pt-3">
                  {more.payments.map((p) => (
                    <li key={p.reference} className="flex justify-between gap-4 text-sm">
                      <span className="min-w-0 text-muted [overflow-wrap:anywhere]">
                        {p.status === 'succeeded'
                          ? 'Paid'
                          : p.status === 'failed'
                            ? 'Payment failed'
                            : 'Payment started'}
                        , {lagosDateTime(p.at)}
                        <span className="block">Paystack {p.reference}</span>
                      </span>
                      <span className="nums shrink-0 font-semibold">
                        {formatNaira(p.amount_kobo)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          )}
        </div>
      </div>
    </>
  )
}
