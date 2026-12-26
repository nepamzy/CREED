import type { Metadata } from 'next'
import { OpenFromAddress } from '@/components/vendor/open-from-address'
import { BankCard } from '@/components/domain/bank-account'
import { ButtonLink } from '@/components/ui/button'
import { PageHeader } from '@/components/ui/card'
import { Section } from '@/components/ui/section'
import { EmptyState, ErrorState } from '@/components/ui/states'
import { formatNaira } from '@/lib/money'
import { lagosDate, lagosDateTime } from '@/lib/time'
import { bankChoices } from '@/server/modules/payments/bank-account'
import { lookupRiderBankAction, saveRiderBankAction } from '@/server/modules/riders/bank-actions'
import { getMyBank, getMyPay, getMyRider, type RiderPay } from '@/server/modules/riders/queries'

export const metadata: Metadata = { title: 'My pay' }

const what = (e: RiderPay['earnings'][number]) =>
  e.kind === 'delivery'
    ? `${e.vendor_name ?? 'Delivery'}${e.area ? ` to ${e.area}` : ''}`
    : e.kind === 'bonus'
      ? 'Bonus'
      : 'Correction'

export default async function RiderPayments() {
  const [me, pay, bank, banks] = await Promise.all([
    getMyRider(),
    getMyPay(),
    getMyBank(),
    bankChoices(),
  ])
  if (!me || !pay)
    return <ErrorState title="We could not load your pay">Reload the page in a moment.</ErrorState>
  if (!me.in_pool && pay.total_kobo === 0)
    return (
      <>
        <OpenFromAddress />
        <PageHeader title="My pay" />
        <div className="max-w-xl space-y-5">
          <p className="text-lg">
            When {me.shop ?? 'your shop'} chooses you for its delivery money, the delivery fee from
            a customer’s online payment goes to the account below. Anything else you agree with the
            shop.
          </p>
          <BankCard
            account={bank}
            banks={banks}
            lookup={lookupRiderBankAction}
            save={saveRiderBankAction}
          />
          <ButtonLink href="/rider/history" variant="secondary">
            See your deliveries
          </ButtonLink>
        </div>
      </>
    )
  return (
    <>
      <PageHeader title="My pay" />
      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
        <section
          aria-labelledby="due-h"
          className="zig-bottom rounded-t-[1.75rem] bg-cuke-400 px-5 pb-11 pt-6 sm:px-8 sm:pt-8"
        >
          <h2 id="due-h" className="text-lg font-semibold">
            To be paid to you
          </h2>
          <p className="display nums mt-1 text-[clamp(2.5rem,10.5vw,4rem)] font-extrabold leading-none tracking-tight">
            {formatNaira(pay.balance_kobo)}
          </p>
          <dl className="mt-6 grid grid-cols-2 gap-x-6 gap-y-3 border-t border-ink/25 pt-4 sm:grid-cols-3">
            <div>
              <dt>Today</dt>
              <dd className="nums text-lg font-bold">{formatNaira(pay.today_kobo)}</dd>
            </div>
            <div>
              <dt>This week</dt>
              <dd className="nums text-lg font-bold">{formatNaira(pay.week_kobo)}</dd>
            </div>
            <div className="col-span-2 sm:col-span-1">
              <dt>Since you started</dt>
              <dd className="nums text-lg font-bold">{formatNaira(pay.total_kobo)}</dd>
              <dd className="text-sm">
                {pay.deliveries} {pay.deliveries === 1 ? 'delivery' : 'deliveries'}
              </dd>
            </div>
          </dl>
        </section>
        <BankCard
          account={bank}
          banks={banks}
          lookup={lookupRiderBankAction}
          save={saveRiderBankAction}
        />
      </div>
      <p className="mt-5 max-w-3xl text-muted">
        You see what a delivery pays before you take it. The money is yours when the customer has
        signed.
      </p>

      <Section title="Payments to you" id="payments" className="mt-10">
        {pay.payments.length === 0 ? (
          <p className="rounded-[1.35rem] border border-line bg-card px-5 py-5 text-muted">
            None yet. Your first payment shows here with its date.
          </p>
        ) : (
          <ul className="overflow-hidden rounded-[1.35rem] border border-line bg-card">
            {pay.payments.map((p) => (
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

      <Section title="What you earned" id="earned">
        {pay.earnings.length === 0 ? (
          <EmptyState
            icon="naira"
            title="Your first delivery shows here"
            action={<ButtonLink href="/rider">See the deliveries</ButtonLink>}
          />
        ) : (
          <ul className="overflow-hidden rounded-[1.35rem] border border-line bg-card">
            {pay.earnings.map((e) => (
              <li
                key={e.id}
                className="flex items-center justify-between gap-4 border-line px-4 py-3 not-first:border-t sm:px-5"
              >
                <span className="min-w-0">
                  <span className="block font-bold [overflow-wrap:anywhere]">{what(e)}</span>
                  <span className="block text-sm text-muted [overflow-wrap:anywhere]">
                    {lagosDateTime(e.created_at)}
                    {e.order_number && (
                      <>
                        , <span className="nums whitespace-nowrap">{e.order_number}</span>
                      </>
                    )}
                    {e.note && `. ${e.note}`}
                  </span>
                </span>
                <span
                  className={
                    e.amount_kobo < 0
                      ? 'display nums shrink-0 font-bold text-danger-700'
                      : 'display nums shrink-0 font-bold'
                  }
                >
                  {e.amount_kobo < 0 ? '−' : ''}
                  {formatNaira(Math.abs(e.amount_kobo))}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </>
  )
}
