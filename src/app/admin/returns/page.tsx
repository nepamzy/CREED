import type { Metadata } from 'next'
import Link from '@/components/ui/link'
import { ReturnDecision } from '@/components/admin/support-forms'
import { Badge } from '@/components/ui/badge'
import { ButtonLink } from '@/components/ui/button'
import { PageHeader } from '@/components/ui/card'
import { Section } from '@/components/ui/section'
import { EmptyState } from '@/components/ui/states'
import { returnStatus } from '@/lib/case-words'
import { lagosDateTime } from '@/lib/time'
import { listReturns, type ReturnRow } from '@/server/modules/support/queries'

export const metadata: Metadata = { title: 'Returns' }

const RULE: Record<string, string> = {
  returnable: 'The shop takes items like this back.',
  not_returnable: 'Items like this cannot be returned. Say yes only when the shop made a mistake.',
  case_by_case: 'The shop and Creed decide each time.',
}

function Row({ r }: { r: ReturnRow }) {
  return (
    <li className="space-y-3 rounded-[1.35rem] border border-line bg-card p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-lg font-bold">
            {r.items.map((i) => `${i.quantity} × ${i.name}`).join(', ')}
          </p>
          <p className="text-sm text-muted">
            <Link
              href={`/admin/orders/${r.order_id}`}
              className="nums font-semibold text-brand-700 hover:underline"
            >
              {r.order_number}
            </Link>
            , asked on {lagosDateTime(r.created_at)}
          </p>
        </div>
        <Badge tone={r.status === 'requested' ? 'warning' : 'neutral'}>
          {returnStatus(r.status)}
        </Badge>
      </div>
      <p className="[overflow-wrap:anywhere]">“{r.reason}”</p>
      {r.status === 'requested' && (
        <p className="text-sm text-muted">{RULE[r.return_rule] ?? RULE.case_by_case}</p>
      )}
      {r.decision_reason && <p className="text-sm text-muted">Your answer: {r.decision_reason}</p>}
      {r.vendor_condition && (
        <p className="text-sm text-muted">The shop says: {r.vendor_condition}</p>
      )}
      {r.status === 'requested' && <ReturnDecision returnId={r.id} />}
      {r.status === 'received_by_vendor' && (
        <ButtonLink href={`/admin/orders/${r.order_id}#money`} variant="secondary">
          Send the money back
        </ButtonLink>
      )}
    </li>
  )
}

export default async function Returns() {
  const all = await listReturns()
  const now = all.filter((r) => ['requested', 'approved', 'received_by_vendor'].includes(r.status))
  const past = all.filter((r) => !now.includes(r))
  return (
    <>
      <PageHeader
        title="Returns"
        subtitle="A customer wants to bring something back. The money goes back only when you send it."
      />
      {all.length === 0 ? (
        <EmptyState title="No returns" icon="return">
          When a customer wants to bring something back, it shows here.
        </EmptyState>
      ) : (
        <>
          <ul className="grid grid-cols-1 gap-4">
            {now.map((r) => (
              <Row key={r.id} r={r} />
            ))}
          </ul>
          {now.length === 0 && (
            <EmptyState title="Nothing is waiting" icon="check-circle">
              All returns are finished.
            </EmptyState>
          )}
          {past.length > 0 && (
            <Section id="past" title="Finished" className="mt-8">
              <ul className="grid grid-cols-1 gap-4">
                {past.map((r) => (
                  <Row key={r.id} r={r} />
                ))}
              </ul>
            </Section>
          )}
        </>
      )}
    </>
  )
}
