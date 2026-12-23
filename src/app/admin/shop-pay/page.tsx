import type { Metadata } from 'next'
import { PaidBefore, PayList, type PayRow } from '@/components/admin/pay-list'
import { Alert } from '@/components/ui/alert'
import { PageHeader } from '@/components/ui/card'
import { Figures } from '@/components/ui/figures'
import { Section } from '@/components/ui/section'
import { EmptyState, ErrorState } from '@/components/ui/states'
import { formatNaira } from '@/lib/money'
import { paymentsMade, shopPay } from '@/server/modules/admin/queries'
import { listSettings } from '@/server/modules/engagement/queries'
import { readField } from '@/server/security/field-crypto'

export const metadata: Metadata = { title: 'Pay shops' }

export default async function ShopPayPage() {
  const [all, made, settings] = await Promise.all([shopPay(), paymentsMade('shop'), listSettings()])
  if (!all) return <ErrorState>What Creed owes could not be read.</ErrorState>
  const split = settings.find((s) => s.key === 'payment_split_enabled')?.value === true
  const owed = all.filter((s) => s.balance_kobo > 0).sort((a, b) => b.balance_kobo - a.balance_kobo)
  const behind = all.filter((s) => s.balance_kobo < 0)
  const rows: PayRow[] = owed.map((s) => ({
    id: s.vendor_id,
    name: s.name,
    href: `/admin/vendors/${s.vendor_id}`,
    balance_kobo: s.balance_kobo,
    facts: `${s.orders} finished ${s.orders === 1 ? 'order' : 'orders'}`,
    last_paid_at: s.last_paid_at,
    bank: s.bank_name
      ? {
          name: s.bank_name,
          number: readField(s.account_cipher),
          last4: s.account_last4,
          holder: s.account_name,
        }
      : null,
  }))
  return (
    <>
      <PageHeader
        title="Pay shops"
        subtitle="What each shop has earned from finished orders, after Creed’s commission."
      />
      {split && (
        <Alert tone="info" title="Paystack pays the shops now" className="mb-6">
          What you see here is only what Paystack did not send, for example orders from before.
        </Alert>
      )}
      <Figures
        items={[
          {
            label: 'To pay',
            value: formatNaira(owed.reduce((n, s) => n + s.balance_kobo, 0)),
            note: `${owed.length} ${owed.length === 1 ? 'shop' : 'shops'}`,
          },
          {
            label: 'Paid until now',
            value: formatNaira(all.reduce((n, s) => n + s.paid_kobo + s.sent_kobo, 0)),
          },
          {
            label: 'Creed kept',
            value: formatNaira(all.reduce((n, s) => n + s.commission_kobo, 0)),
            note: 'commission of all time',
          },
        ]}
      />
      <Section id="owed" title="Waiting for their money">
        {rows.length === 0 ? (
          <EmptyState title="Every shop is paid" icon="check-circle">
            When an order is finished, the shop’s part shows here.
          </EmptyState>
        ) : (
          <PayList rows={rows} kind="shop" />
        )}
      </Section>
      {behind.length > 0 && (
        <Section
          id="behind"
          title="Got more than they earned"
          description="This happens when a customer gets money back after the shop was paid. It comes off their next orders."
        >
          <ul className="overflow-hidden rounded-[1.35rem] border border-line bg-card">
            {behind.map((s) => (
              <li
                key={s.vendor_id}
                className="flex justify-between gap-4 border-line px-4 py-3 not-first:border-t sm:px-5"
              >
                <span className="font-semibold">{s.name}</span>
                <span className="nums font-bold">{formatNaira(-s.balance_kobo)}</span>
              </li>
            ))}
          </ul>
        </Section>
      )}
      <Section id="paid" title="Payments you wrote down">
        <PaidBefore rows={made} />
      </Section>
    </>
  )
}
