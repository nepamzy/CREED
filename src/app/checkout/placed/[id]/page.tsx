import type { Metadata } from 'next'
import Link from '@/components/ui/link'
import { notFound, redirect } from 'next/navigation'
import { z } from 'zod'
import { ActionForm } from '@/components/forms/action-form'
import { AppOffer } from '@/components/shells/app-offer'
import { Bill } from '@/components/shop/bill'
import { CheckPayment, StillOnItsWay } from '@/components/shop/check-payment'
import { ButtonLink } from '@/components/ui/button'
import { Icon } from '@/components/ui/icons'
import { mockPaymentsAllowed, paystackConfig, paystackIsLive } from '@/lib/env'
import { formatNaira } from '@/lib/money'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { mockPayCheckoutAction } from '@/server/modules/cart-and-checkout/actions'
import { pushConfig } from '@/server/modules/engagement/push'
import { payCheckoutAction } from '@/server/modules/payments/actions'

export const metadata: Metadata = { title: 'Order placed', robots: { index: false } }
export const dynamic = 'force-dynamic'

type Placed = {
  id: string
  order_number: string
  vendor_name: string
  fulfilment: 'pickup' | 'delivery'
  status: string
  total_kobo: number
  pay_on_delivery: boolean
  upfront_kobo: number | null
  is_food: boolean
  paid: boolean
  fee_kobo: number
  door_charge_kobo: number
}
type Summary = {
  orders: Placed[]
  pay_now_count: number
  pay_now_items_kobo: number
  pay_now_charge_kobo: number
  pay_now_total_kobo: number
}

const stateOf = (o: Placed) =>
  o.paid
    ? 'Paid'
    : o.upfront_kobo && o.status !== 'PENDING_PAYMENT' && o.status !== 'CANCELLED'
      ? `${formatNaira(o.upfront_kobo)} paid, ${formatNaira(o.total_kobo - o.upfront_kobo)} when it reaches you`
      : o.pay_on_delivery && o.fee_kobo > 0 && o.fee_kobo < o.total_kobo
        ? `Delivery fee ${formatNaira(o.fee_kobo)} when the rider has it, ${formatNaira(o.total_kobo - o.fee_kobo)} when it arrives`
        : o.pay_on_delivery
          ? `Pay ${formatNaira(o.total_kobo + o.door_charge_kobo)} when ${o.fulfilment === 'delivery' ? 'it arrives' : 'you collect it'}`
          : o.status === 'PENDING_PAYMENT'
            ? 'Waiting for your payment'
            : o.status === 'CANCELLED'
              ? 'Ended'
              : 'Placed'

/** Right after checkout: what was ordered, what is left to pay, and what happens next. */
export default async function PlacedPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ paying?: string }>
}) {
  const [{ id }, { paying }] = await Promise.all([params, searchParams])
  if (!z.uuid().safeParse(id).success) notFound()
  const sb = await createSupabaseServerClient()
  const { data, error } = await sb.rpc('checkout_summary', { p_checkout: id })
  const s = data as Summary | null
  if (error || !s || s.orders.length === 0) notFound()
  const one = s.orders.length === 1
  const owing = s.pay_now_count > 0
  // nobody paid in time: each order has its own page, where late money can still be found
  if (s.orders.every((o) => o.status === 'CANCELLED'))
    redirect(one ? `/orders/${s.orders[0]!.id}` : '/orders')
  const delivered = s.orders.some((o) => o.fulfilment === 'delivery')
  const online = Boolean(paystackConfig())
  const steps = [
    'The shop says yes and packs it.',
    delivered
      ? 'A rider brings it. You can follow them on the map.'
      : 'You go to the shop with your code.',
    'You check it, then sign. Nobody else can sign for you.',
  ]
  return (
    <div className="mx-auto max-w-xl">
      <div className="mb-7 text-center">
        <span
          className={`mx-auto mb-4 grid size-18 -rotate-6 place-items-center rounded-[1.4rem] ${owing ? 'bg-brand-50 text-brand-700' : 'bg-cuke-400 text-ink'}`}
        >
          <Icon name={owing ? 'card' : 'check'} size={36} />
        </span>
        <h1 className="text-3xl font-bold sm:text-4xl">
          {owing
            ? 'One step left: pay'
            : one
              ? 'Your order is in'
              : `Your ${s.orders.length} orders are in`}
        </h1>
        <p className="mt-2 text-lg text-muted">
          {owing
            ? 'The shop starts as soon as your payment lands.'
            : 'We told the shop. You will hear from us when it moves.'}
        </p>
      </div>

      {owing && (
        <div className="mb-8">
          {paying && <StillOnItsWay />}
          <Bill
            title={
              s.pay_now_count === 1 ? 'To pay now' : `To pay now, for ${s.pay_now_count} orders`
            }
            lines={[
              {
                label: s.orders.some((o) => o.upfront_kobo) ? 'Due now' : 'Items and delivery',
                kobo: s.pay_now_items_kobo,
              },
              ...(s.pay_now_charge_kobo > 0
                ? [
                    {
                      label: 'Payment charge',
                      kobo: s.pay_now_charge_kobo,
                      note: 'Goes to Paystack, not to us or the shop.',
                    },
                  ]
                : []),
            ]}
            total={[{ label: 'You pay', kobo: s.pay_now_total_kobo }]}
          />
          <div className="mt-4 space-y-3">
            {online ? (
              <>
                <ActionForm
                  action={payCheckoutAction}
                  submitLabel={
                    paystackIsLive()
                      ? `Pay ${formatNaira(s.pay_now_total_kobo)}`
                      : `Pay ${formatNaira(s.pay_now_total_kobo)} (test, no real money)`
                  }
                  pendingLabel="Opening the payment page…"
                  size="lg"
                >
                  <input type="hidden" name="checkoutId" value={id} />
                </ActionForm>
                <CheckPayment checkoutId={id} />
              </>
            ) : mockPaymentsAllowed() ? (
              <ActionForm
                action={mockPayCheckoutAction}
                submitLabel="Pretend to pay (this computer only)"
                pendingLabel="Paying…"
                size="lg"
              >
                <input type="hidden" name="checkoutId" value={id} />
              </ActionForm>
            ) : (
              <p className="rounded-2xl bg-warning-50 px-4 py-3 font-semibold text-warning-700">
                Online payment is not open yet. We keep your order for 30 minutes.
              </p>
            )}
          </div>
        </div>
      )}

      <ul className="space-y-3">
        {s.orders.map((o) => (
          <li key={o.id}>
            <Link
              href={`/orders/${o.id}`}
              className="flex items-center gap-4 rounded-[1.35rem] border border-line p-4 hover:border-line-strong"
            >
              <span className="min-w-0 flex-1">
                <b className="block truncate text-lg">{o.vendor_name}</b>
                <span className="block text-muted">
                  {o.order_number}. {stateOf(o)}.
                </span>
              </span>
              <span className="display shrink-0 text-lg">{formatNaira(o.total_kobo)}</span>
              <Icon name="chevron-right" size={22} className="shrink-0 text-muted" />
            </Link>
          </li>
        ))}
      </ul>

      {!owing && (
        <section aria-labelledby="next-h" className="mt-9">
          <h2 id="next-h" className="mb-4 text-xl font-bold">
            What happens next
          </h2>
          <ol className="space-y-4">
            {steps.map((t, i) => (
              <li key={t} className="flex gap-4">
                <span
                  aria-hidden="true"
                  className="display grid size-9 shrink-0 place-items-center rounded-full bg-brand-50 text-brand-700"
                >
                  {i + 1}
                </span>
                <span className="pt-1">{t}</span>
              </li>
            ))}
          </ol>
          <AppOffer inPage to="customer" publicKey={pushConfig()?.publicKey ?? null} />
          <div className="mt-7 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <ButtonLink href={one ? `/orders/${s.orders[0]!.id}` : '/orders'} size="lg">
              {one ? 'Follow my order' : 'Follow my orders'}
            </ButtonLink>
            <ButtonLink href="/" size="lg" variant="secondary">
              Keep shopping
            </ButtonLink>
          </div>
        </section>
      )}
    </div>
  )
}
