import type { Metadata } from 'next'
import { PaidBefore, PayList, PayoutsStopped, type PayRow } from '@/components/admin/pay-list'
import { Alert } from '@/components/ui/alert'
import { PageHeader } from '@/components/ui/card'
import { Figures } from '@/components/ui/figures'
import { SearchBar } from '@/components/ui/list-controls'
import { Pager } from '@/components/ui/pager'
import { Section } from '@/components/ui/section'
import { EmptyState, ErrorState } from '@/components/ui/states'
import { formatNaira } from '@/lib/money'
import { paymentsMade, shopPay } from '@/server/modules/admin/queries'
import { listSettings, pageParam } from '@/server/modules/engagement/queries'
import { readField } from '@/server/security/field-crypto'

export const metadata: Metadata = { title: 'Pay shops' }

export default async function ShopPayPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; page?: string }>
}) {
  const sp = await searchParams
  const page = pageParam(sp.page)
  const q = (sp.q ?? '').trim().slice(0, 60)
  const [data, made, settings] = await Promise.all([
    shopPay(q, page),
    paymentsMade('shop'),
    listSettings(),
  ])
  if (!data) return <ErrorState>What Creed owes could not be read.</ErrorState>
  const split = settings.find((s) => s.key === 'payment_split_enabled')?.value === true
  const rows: PayRow[] = data.rows.map((s) => ({
    id: s.vendor_id,
    name: s.name,
    href: `/admin/vendors/${s.vendor_id}`,
    balance_kobo: s.balance_kobo,
    facts: `${s.orders} finished ${s.orders === 1 ? 'order' : 'orders'}`,
    last_paid_at: s.last_paid_at,
    readyAt: s.ready_at,
    held_kobo: s.held_kobo ?? 0,
    held_why: s.held_why,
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
      {data.stopped && <PayoutsStopped />}
      {split && (
        <Alert tone="info" title="Paystack pays the shops now" className="mb-6">
          What you see here is only what Paystack did not send, for example orders from before.
        </Alert>
      )}
      <Figures
        items={[
          {
            label: 'To pay',
            value: formatNaira(data.to_pay_kobo),
            note: `${data.waiting} ${data.waiting === 1 ? 'shop' : 'shops'}`,
          },
          {
            label: 'Paid until now',
            value: formatNaira(data.paid_kobo),
          },
          {
            label: 'Creed kept',
            value: formatNaira(data.kept_kobo),
            note: 'commission of all time',
          },
        ]}
      />
      <Section id="owed" title="Waiting for their money">
        {(rows.length > 0 || q) && (data.waiting > 10 || q) && (
          <SearchBar
            action="/admin/shop-pay"
            q={q}
            label="Find a shop"
            placeholder="Name of the shop"
          />
        )}
        {rows.length > 0 ? (
          <PayList rows={rows} kind="shop" stopped={data.stopped} />
        ) : q ? (
          <EmptyState title={`Nobody called “${q}” is waiting`} icon="search">
            Check the name. A shop that has all its money is not on this list.
          </EmptyState>
        ) : (
          <EmptyState title="Every shop is paid" icon="check-circle">
            When an order is finished, the shop’s part shows here.
          </EmptyState>
        )}
        <Pager basePath="/admin/shop-pay" page={page} hasMore={data.more} params={{ q }} />
      </Section>
      {data.behind.length > 0 && page === 1 && !q && (
        <Section
          id="behind"
          title="Got more than they earned"
          description="This happens when a customer gets money back after the shop was paid. It comes off their next orders."
        >
          <ul className="overflow-hidden rounded-[1.35rem] border border-line bg-card">
            {data.behind.map((s) => (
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
