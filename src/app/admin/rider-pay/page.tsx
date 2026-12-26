import type { Metadata } from 'next'
import { CorrectPayForm } from '@/components/admin/pay-forms'
import { PaidBefore, PayList, PayoutsStopped, type PayRow } from '@/components/admin/pay-list'
import { PageHeader } from '@/components/ui/card'
import { Figures } from '@/components/ui/figures'
import { Icon } from '@/components/ui/icons'
import { SearchBar } from '@/components/ui/list-controls'
import { Pager } from '@/components/ui/pager'
import { Section } from '@/components/ui/section'
import { EmptyState, ErrorState } from '@/components/ui/states'
import { formatNaira } from '@/lib/money'
import { paymentsMade, riderPay } from '@/server/modules/admin/queries'
import { pageParam } from '@/server/modules/engagement/queries'
import { readField } from '@/server/security/field-crypto'

export const metadata: Metadata = { title: 'Pay riders' }

export default async function RiderPayPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; page?: string }>
}) {
  const sp = await searchParams
  const page = pageParam(sp.page)
  const q = (sp.q ?? '').trim().slice(0, 60)
  const [data, made] = await Promise.all([riderPay(q, page), paymentsMade('rider')])
  if (!data) return <ErrorState>What Creed owes could not be read.</ErrorState>
  const rows: PayRow[] = data.rows.map((r) => ({
    id: r.rider_id,
    name: r.name,
    href: `/admin/riders/${r.rider_id}`,
    balance_kobo: r.balance_kobo,
    facts: `${r.deliveries} ${r.deliveries === 1 ? 'delivery' : 'deliveries'}`,
    last_paid_at: r.last_paid_at,
    readyAt: r.ready_at,
    held_kobo: r.held_kobo ?? 0,
    held_why: r.held_why,
    bank: r.bank_name
      ? {
          name: r.bank_name,
          number: readField(r.account_cipher),
          last4: r.account_last4,
          holder: r.account_name,
        }
      : null,
  }))
  return (
    <>
      <PageHeader title="Pay riders" subtitle="What riders earned with deliveries for Creed." />
      {data.stopped && <PayoutsStopped />}
      <Figures
        items={[
          {
            label: 'To pay',
            value: formatNaira(data.to_pay_kobo),
            note: `${data.waiting} ${data.waiting === 1 ? 'rider' : 'riders'}`,
          },
          {
            label: 'Paid until now',
            value: formatNaira(data.paid_kobo),
          },
          { label: 'Deliveries', value: data.deliveries },
        ]}
      />
      <Section id="owed" title="Waiting for their money">
        {(rows.length > 0 || q) && (data.waiting > 10 || q) && (
          <SearchBar
            action="/admin/rider-pay"
            q={q}
            label="Find a rider"
            placeholder="Name of the rider"
          />
        )}
        {rows.length > 0 ? (
          <PayList
            rows={rows}
            kind="rider"
            stopped={data.stopped}
            extra={(r) => (
              <details className="group border-t border-line">
                <summary className="flex min-h-13 cursor-pointer list-none items-center justify-between px-4 font-semibold hover:bg-surface sm:px-5 [&::-webkit-details-marker]:hidden">
                  Add or take off money
                  <Icon
                    name="chevron-down"
                    size={20}
                    className="text-muted transition-transform group-open:rotate-180"
                  />
                </summary>
                <div className="px-4 pb-5 pt-1 sm:px-5">
                  <CorrectPayForm id={r.id} />
                </div>
              </details>
            )}
          />
        ) : q ? (
          <EmptyState title={`Nobody called “${q}” is waiting`} icon="search">
            Check the name. A rider who has all their money is not on this list.
          </EmptyState>
        ) : (
          <EmptyState title="Every rider is paid" icon="check-circle">
            When a delivery is finished, the rider’s part shows here.
          </EmptyState>
        )}
        <Pager basePath="/admin/rider-pay" page={page} hasMore={data.more} params={{ q }} />
      </Section>
      <Section id="paid" title="Payments you wrote down">
        <PaidBefore rows={made} />
      </Section>
    </>
  )
}
