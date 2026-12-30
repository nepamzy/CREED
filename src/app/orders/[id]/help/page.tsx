import type { Metadata } from 'next'
import Link from '@/components/ui/link'
import { notFound, redirect } from 'next/navigation'
import { CustomerReturnForm, OpenCaseForm } from '@/components/domain/support-forms'
import { Badge } from '@/components/ui/badge'
import { PageHeader } from '@/components/ui/card'
import { Icon } from '@/components/ui/icons'
import { caseStatus, caseTone, caseType, returnStatus } from '@/lib/case-words'
import { getOrder } from '@/server/modules/orders-and-state-machine/queries'
import { experienceOf } from '@/server/modules/identity-and-access/policy'
import { loadMe } from '@/server/modules/identity-and-access/guard'
import { getItemBalances, listMyCases, listReturns } from '@/server/modules/support/queries'

export const metadata: Metadata = { title: 'Something is wrong' }

const RETURNABLE = [
  'COMPLETED',
  'DELIVERED',
  'DISPUTED',
  'RETURN_REQUESTED',
  'RETURN_IN_PROGRESS',
  'RETURNED_TO_VENDOR',
  'PARTIALLY_REFUNDED',
]

export default async function OrderHelp({ params }: { params: Promise<{ id: string }> }) {
  const id = (await params).id
  const found = await getOrder(id)
  if (!found) notFound()
  // a shop's account buys too: what it sold is looked at in the shop, not here
  const { who: me } = await loadMe()
  if (found.order.customer_id !== me.userId && experienceOf(me) === 'vendor')
    redirect(`/vendor/orders/${found.order.id}`)
  const { order } = found
  const [balances, returns, cases] = await Promise.all([
    getItemBalances(id),
    listReturns(id),
    listMyCases(),
  ])
  const mine = cases.filter((c) => c.order_number === order.order_number)
  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader
        title="Something is wrong"
        subtitle={`${order.vendor_name}, order ${order.order_number}`}
        breadcrumbs={[
          { label: 'My orders', href: '/orders' },
          { label: order.order_number, href: `/orders/${id}` },
          { label: 'Help' },
        ]}
      />
      {mine.length > 0 && (
        <ul className="mb-6 divide-y divide-line overflow-hidden rounded-[1.35rem] border border-line">
          {mine.map((c) => (
            <li key={c.id}>
              <Link
                href={`/cases/${c.id}`}
                className="flex items-center gap-3 px-4 py-4 hover:bg-surface"
              >
                <b className="flex-1">{caseType(c.case_type)}</b>
                <Badge tone={caseTone(c.status)}>{caseStatus(c.status)}</Badge>
                <Icon name="chevron-right" size={20} className="text-muted" />
              </Link>
            </li>
          ))}
        </ul>
      )}
      {order.status === 'PENDING_PAYMENT' ? (
        <p className="rounded-[1.35rem] bg-surface px-5 py-4">
          This order is not paid yet, so there is nothing to report. You can cancel it on the order
          page.
        </p>
      ) : (
        <section aria-labelledby="report-h">
          <h2 id="report-h" className="text-xl font-bold">
            Tell us what happened
          </h2>
          <p className="mb-4 mt-1 text-muted">
            A person reads every report, and the shop is not paid while we look at it. Report it on
            the day you get your order.
          </p>
          <OpenCaseForm orderId={id} existing={mine.length} />
        </section>
      )}
      {(returns.length > 0 || RETURNABLE.includes(order.status)) && (
        <section aria-labelledby="return-h" className="mt-10 border-t border-line pt-8">
          <h2 id="return-h" className="text-xl font-bold">
            Take something back
          </h2>
          {returns.length > 0 && (
            <ul className="mt-3 space-y-3" aria-label="What you asked to return">
              {returns.map((r) => (
                <li key={r.id} className="rounded-[1.35rem] border border-line px-4 py-3">
                  <b>{returnStatus(r.status)}</b>
                  <p>{r.items.map((i) => `${i.quantity} × ${i.name}`).join(', ')}</p>
                  {r.decision_reason && <p className="text-muted">{r.decision_reason}</p>}
                </li>
              ))}
            </ul>
          )}
          {RETURNABLE.includes(order.status) && (
            <div className="mt-4">
              <CustomerReturnForm orderId={id} items={balances ?? []} existing={returns.length} />
            </div>
          )}
        </section>
      )}
    </div>
  )
}
