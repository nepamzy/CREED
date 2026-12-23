import type { Metadata } from 'next'
import { OpenFromAddress } from '@/components/vendor/open-from-address'
import { BankCard } from '@/components/domain/bank-account'
import { BarChart } from '@/components/ui/bar-chart'
import { ButtonLink } from '@/components/ui/button'
import { Card, PageHeader } from '@/components/ui/card'
import { Section } from '@/components/ui/section'
import { EmptyState, ErrorState } from '@/components/ui/states'
import { formatNaira } from '@/lib/money'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { lagosDate, lagosDay } from '@/lib/time'
import { bankChoices } from '@/server/modules/payments/bank-account'
import {
  lookupVendorBankAction,
  saveVendorBankAction,
} from '@/server/modules/vendors-and-catalogue/bank-actions'
import { shopHome, shopMoney } from '@/server/modules/vendors-and-catalogue/shop-desk'
import { getMyVendor } from '@/server/modules/vendors-and-catalogue/vendor-queries'

export const metadata: Metadata = { title: 'Earnings' }

type Bank = {
  set: boolean
  bank_name?: string
  account_name?: string
  account_masked?: string
  ready_at?: string | null
}

export default async function Earnings() {
  const vendor = await getMyVendor()
  if (!vendor) return <ErrorState title="We could not load your shop" />
  const owner = vendor.staff_role === 'owner'
  const sb = await createSupabaseServerClient()
  const [m, home, { data }, banks] = await Promise.all([
    shopMoney(vendor.id),
    shopHome(vendor.id),
    sb.rpc('my_vendor_bank', { p_vendor: vendor.id }),
    // needed both to add an account and to change it
    owner ? bankChoices() : Promise.resolve([]),
  ])
  if (!m)
    return (
      <ErrorState title="We could not load your earnings">Reload the page in a moment.</ErrorState>
    )
  const share = `${m.rates.commission_bps / 100}%`
  return (
    <>
      <OpenFromAddress />
      <PageHeader title="Earnings" />
      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
        <section
          aria-labelledby="due-h"
          className="zig-bottom rounded-t-[1.75rem] bg-cuke-400 px-5 pb-11 pt-6 sm:px-8 sm:pt-8"
        >
          <h2 id="due-h" className="text-lg font-semibold">
            To be paid to you
          </h2>
          <p className="display nums mt-1 text-[clamp(2.5rem,10.5vw,4rem)] font-extrabold leading-none tracking-tight">
            {formatNaira(m.balance_kobo)}
          </p>
          <dl className="mt-6 grid grid-cols-1 gap-x-8 gap-y-3 border-t border-ink/25 pt-4 sm:grid-cols-2">
            <div>
              <dt>On the way</dt>
              <dd className="nums text-lg font-bold">{formatNaira(m.pending.due_kobo)}</dd>
              <dd className="text-sm">
                {m.pending.orders === 0
                  ? 'No open orders'
                  : `${m.pending.orders} open ${m.pending.orders === 1 ? 'order' : 'orders'}, yours once the customer has it`}
              </dd>
            </div>
            <div>
              <dt>Paid to you so far</dt>
              <dd className="nums text-lg font-bold">
                {formatNaira(m.paid_kobo + m.finalised.sent_kobo)}
              </dd>
              <dd className="text-sm">
                from {m.finalised.orders} finished {m.finalised.orders === 1 ? 'order' : 'orders'}
              </dd>
            </div>
          </dl>
        </section>
        <BankCard
          account={(data as Bank | null) ?? { set: false }}
          banks={banks}
          lookup={lookupVendorBankAction}
          save={saveVendorBankAction}
          locked={owner ? undefined : 'The owner of the shop still has to add a bank account.'}
        />
      </div>

      <p className="mt-5 max-w-3xl text-muted">
        Money from an order is yours when the customer has it. Creed keeps {share} of what you sold,
        after discounts, and nothing else: no monthly fee, no fee for adding items.
        {m.finalised.commission_reversed_kobo > 0 &&
          ` When an order is refunded, our share goes back too (${formatNaira(m.finalised.commission_reversed_kobo)} so far).`}
      </p>

      {home && (
        <Section title="Sales, last two weeks" id="sales" className="mt-10">
          <Card>
            <BarChart
              data={home.by_day.map((d) => ({
                label: lagosDay(d.day),
                value: d.sales_kobo,
                note: `${d.orders} ${d.orders === 1 ? 'order' : 'orders'}`,
              }))}
              label="Sales per day in the last two weeks"
              unit="naira"
            />
          </Card>
        </Section>
      )}

      <Section title="Payments to you" id="payments">
        {m.payments.length === 0 ? (
          <p className="rounded-[1.35rem] border border-line bg-card px-5 py-5 text-muted">
            {m.finalised.sent_kobo > 0
              ? `${formatNaira(m.finalised.sent_kobo)} went straight from the customers’ payments to your bank.`
              : 'None yet. Your first payment shows here with its date.'}
          </p>
        ) : (
          <ul className="overflow-hidden rounded-[1.35rem] border border-line bg-card">
            {m.payments.map((p) => (
              <li
                key={p.id}
                className="flex items-center justify-between gap-4 border-line px-4 py-3 not-first:border-t sm:px-5"
              >
                <span className="min-w-0">
                  <span className="block font-bold">{lagosDate(p.created_at)}</span>
                  {p.note && (
                    <span className="block text-sm text-muted [overflow-wrap:anywhere]">
                      {p.note}
                    </span>
                  )}
                </span>
                <span className="display nums shrink-0 font-bold">
                  {formatNaira(p.amount_kobo)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title="Finished orders" id="orders" description="What each one brought you.">
        {m.recent.length === 0 ? (
          <EmptyState
            icon="receipt"
            title="No finished order yet"
            action={<ButtonLink href="/vendor/promote">Tell people about your shop</ButtonLink>}
          />
        ) : (
          <ul className="overflow-hidden rounded-[1.35rem] border border-line bg-card">
            {m.recent.map((r) => (
              <li
                key={r.order_id}
                className="flex items-center justify-between gap-4 border-line px-4 py-3 not-first:border-t sm:px-5"
              >
                <span className="min-w-0">
                  <span className="nums block font-bold">{r.order_number}</span>
                  <span className="block text-sm text-muted">
                    {lagosDate(r.completed_at)}. Sold {formatNaira(r.gross_kobo)}, Creed{' '}
                    {formatNaira(r.commission_kobo - r.commission_reversed_kobo)}
                    {r.shop_delivery_kobo > 0 &&
                      `, delivery ${formatNaira(r.shop_delivery_kobo)} to you`}
                    {r.shop_delivery_kobo < 0 &&
                      `, free delivery ${formatNaira(-r.shop_delivery_kobo)}`}
                    {r.refunded_kobo > 0 && `, refunded ${formatNaira(r.refunded_kobo)}`}
                  </span>
                </span>
                <span className="display nums shrink-0 font-bold">
                  {formatNaira(r.payable_kobo)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </>
  )
}
