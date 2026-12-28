import type { Metadata } from 'next'
import Link from '@/components/ui/link'
import { RefundAnswer } from '@/components/admin/order-forms'
import { FlagSolved } from '@/components/admin/support-forms'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { PageHeader } from '@/components/ui/card'
import { Pager } from '@/components/ui/pager'
import { Section } from '@/components/ui/section'
import { EmptyState } from '@/components/ui/states'
import { paystackConfig } from '@/lib/env'
import { formatNaira } from '@/lib/money'
import { REFUND_WORDS, refundTone } from '@/lib/staff-words'
import { lagosDateTime } from '@/lib/time'
import { openPaymentFlags } from '@/server/modules/admin/queries'
import { pageParam } from '@/server/modules/engagement/queries'
import { STAFF_PAGE, staffListRefunds } from '@/server/modules/support/queries'

export const metadata: Metadata = { title: 'Payments and refunds' }

const WHY: Record<string, { title: string; text: string }> = {
  amount_mismatch: {
    title: 'A payment has the wrong amount',
    text: 'The order was not marked as paid. Look at the payment in Paystack and talk to the customer.',
  },
  late_payment: {
    title: 'A payment came after the order had ended',
    text: 'The customer paid too late. Open the order and send the money back.',
  },
  duplicate_payment: {
    title: 'A customer paid twice',
    text: 'Send the second payment back from your Paystack account.',
  },
  unknown_reference: {
    title: 'A payment that belongs to no order',
    text: 'Look at it in Paystack. It may be a payment that you took outside Creed.',
  },
  vendor_rejected_paid_order: {
    title: 'A paid order was stopped before it left the shop',
    text: 'If the shop declined it, the money goes back by itself. If the customer could not receive it, send it back from the order.',
  },
  refund_outcome_unknown: {
    title: 'Paystack did not answer to a refund',
    text: 'Look at Refunds in Paystack, then write down below what you see.',
  },
  refund_outcome_conflict: {
    title: 'Paystack gave two different answers to a refund',
    text: 'Nothing was changed. Look at it in Paystack.',
  },
  refund_failed: {
    title: 'Money did not go back',
    text: 'Paystack could not send it, so it is in your Paystack account again. Open the order and send it once more.',
  },
  refund_needs_account: {
    title: 'Paystack does not know where to send the money',
    text: 'This happens after a bank transfer. Ask the customer for their account number, open Refunds in Paystack, choose this refund and type it there. This line goes away by itself when the money has gone.',
  },
}

export default async function Payments({
  searchParams,
}: {
  searchParams: Promise<{ page?: string }>
}) {
  const page = pageParam((await searchParams).page)
  const [flags, refunds] = await Promise.all([
    openPaymentFlags(),
    staffListRefunds(undefined, page),
  ])
  const pay = paystackConfig()
  return (
    <>
      <PageHeader
        title="Payments and refunds"
        subtitle="Only payments that need a person show here. The rest works by itself."
      />
      {!pay ? (
        <Alert tone="warning" title="Paystack is not connected yet" className="mb-6">
          Nobody can pay and no money can go back. Add the Paystack keys in the hosting settings.
        </Alert>
      ) : (
        <>
          {!pay.hears && (
            <Alert
              tone="warning"
              title="Creed cannot check Paystack’s messages yet"
              className="mb-6"
            >
              With a restricted key it takes one more secret. Open Paystack, go to Developers and
              API configuration, make a webhook signing secret, and add it in the hosting settings
              as PAYSTACK_WEBHOOK_SECRET. Until then a payment only counts when the customer comes
              back to Creed after paying.
            </Alert>
          )}
          {pay.mode === 'test' && (
            <Alert tone="info" title="Paystack is in test mode" className="mb-6">
              Payments are not real yet. Add the live keys in the hosting settings when you are
              ready.
            </Alert>
          )}
        </>
      )}
      <Section id="look" title="To look at">
        {flags.length === 0 ? (
          <EmptyState title="Every payment is fine" icon="check-circle" />
        ) : (
          <ul className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {flags.map((f) => {
              const w = WHY[f.reason] ?? { title: f.reason.replaceAll('_', ' '), text: '' }
              return (
                <li
                  key={f.id}
                  className="space-y-3 rounded-[1.35rem] border-2 border-warning-700/40 bg-card p-4 sm:p-5"
                >
                  <div>
                    <h3 className="text-lg font-bold">{w.title}</h3>
                    <p className="text-sm text-muted">
                      {f.order_id && (
                        <>
                          <Link
                            href={`/admin/orders/${f.order_id}`}
                            className="nums font-semibold text-brand-700 hover:underline"
                          >
                            {f.order_number ?? 'The order'}
                          </Link>
                          ,{' '}
                        </>
                      )}
                      {lagosDateTime(f.created_at)}
                    </p>
                  </div>
                  <p>{w.text}</p>
                  <FlagSolved flagId={f.id} />
                </li>
              )
            })}
          </ul>
        )}
      </Section>
      <Section id="refunds" title="Money that went back">
        {refunds.length === 0 ? (
          <EmptyState title="No refunds" icon="refund">
            When a shop declines an order or you send money back, it shows here.
          </EmptyState>
        ) : (
          <ul className="overflow-hidden rounded-[1.35rem] border border-line bg-card">
            {refunds.map((r) => (
              <li key={r.id} className="space-y-3 border-line px-4 py-3 not-first:border-t sm:px-5">
                <div className="flex items-start justify-between gap-4">
                  <span className="min-w-0">
                    <Link
                      href={`/admin/orders/${r.order_id}`}
                      className="nums font-bold text-brand-700 hover:underline"
                    >
                      {r.order_number}
                    </Link>
                    <span className="block text-sm text-muted [overflow-wrap:anywhere]">
                      {lagosDateTime(r.created_at)}
                      {r.reason ? `. ${r.reason}` : ''}
                    </span>
                  </span>
                  <span className="shrink-0 text-right">
                    <span className="nums block font-bold">{formatNaira(r.amount_kobo)}</span>
                    <Badge tone={refundTone(r.status)}>{REFUND_WORDS[r.status] ?? r.status}</Badge>
                  </span>
                </div>
                {r.status === 'reconciliation_required' && <RefundAnswer refundId={r.id} />}
              </li>
            ))}
          </ul>
        )}
        <Pager basePath="/admin/payments" page={page} hasMore={refunds.length === STAFF_PAGE} />
      </Section>
    </>
  )
}
