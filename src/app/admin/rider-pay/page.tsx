import type { Metadata } from 'next'
import { CorrectPayForm } from '@/components/admin/pay-forms'
import { PaidBefore, PayList, type PayRow } from '@/components/admin/pay-list'
import { PageHeader } from '@/components/ui/card'
import { Figures } from '@/components/ui/figures'
import { Icon } from '@/components/ui/icons'
import { Section } from '@/components/ui/section'
import { EmptyState, ErrorState } from '@/components/ui/states'
import { formatNaira } from '@/lib/money'
import { paymentsMade, riderPay } from '@/server/modules/admin/queries'
import { readField } from '@/server/security/field-crypto'

export const metadata: Metadata = { title: 'Pay riders' }

export default async function RiderPayPage() {
  const [all, made] = await Promise.all([riderPay(), paymentsMade('rider')])
  if (!all) return <ErrorState>What Creed owes could not be read.</ErrorState>
  const owed = all.filter((r) => r.balance_kobo > 0).sort((a, b) => b.balance_kobo - a.balance_kobo)
  const rows: PayRow[] = owed.map((r) => ({
    id: r.rider_id,
    name: r.name,
    href: `/admin/riders/${r.rider_id}`,
    balance_kobo: r.balance_kobo,
    facts: `${r.deliveries} ${r.deliveries === 1 ? 'delivery' : 'deliveries'}`,
    last_paid_at: r.last_paid_at,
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
      <Figures
        items={[
          {
            label: 'To pay',
            value: formatNaira(owed.reduce((n, r) => n + r.balance_kobo, 0)),
            note: `${owed.length} ${owed.length === 1 ? 'rider' : 'riders'}`,
          },
          {
            label: 'Paid until now',
            value: formatNaira(all.reduce((n, r) => n + r.paid_kobo, 0)),
          },
          { label: 'Deliveries', value: all.reduce((n, r) => n + r.deliveries, 0) },
        ]}
      />
      <Section id="owed" title="Waiting for their money">
        {rows.length === 0 ? (
          <EmptyState title="Every rider is paid" icon="check-circle">
            When a delivery is finished, the rider’s part shows here.
          </EmptyState>
        ) : (
          <PayList
            rows={rows}
            kind="rider"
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
        )}
      </Section>
      <Section id="paid" title="Payments you wrote down">
        <PaidBefore rows={made} />
      </Section>
    </>
  )
}
