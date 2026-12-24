import type { Metadata } from 'next'
import Link from '@/components/ui/link'
import { AnotherRider } from '@/components/admin/order-forms'
import { IssueSolved } from '@/components/admin/support-forms'
import { ButtonLink } from '@/components/ui/button'
import { PageHeader } from '@/components/ui/card'
import { EmptyState } from '@/components/ui/states'
import { ISSUE_WORDS } from '@/lib/staff-words'
import { lagosDateTime } from '@/lib/time'
import { listOpenRiderIssues } from '@/server/modules/riders/queries'

export const metadata: Metadata = { title: 'Problems on the road' }

const ON_THE_ROAD = [
  'PICKED_UP_BY_RIDER',
  'EN_ROUTE',
  'ARRIVAL_DETECTED',
  'AWAITING_RECIPIENT_PROOF',
]

export default async function RiderIssues() {
  const issues = await listOpenRiderIssues()
  return (
    <>
      <PageHeader
        title="Problems on the road"
        subtitle="A rider needs help right now. Call them first."
      />
      {issues.length === 0 ? (
        <EmptyState title="All riders are fine" icon="bike">
          When a rider reports a problem, it shows here at once.
        </EmptyState>
      ) : (
        <ul className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {issues.map((i) => (
            <li
              key={i.id}
              className="space-y-3 rounded-[1.35rem] border-2 border-warning-700/40 bg-card p-4 sm:p-5"
            >
              <div>
                <h2 className="text-lg font-bold">{ISSUE_WORDS[i.reason] ?? i.reason}</h2>
                <p className="text-sm text-muted">
                  <Link
                    href={`/admin/orders/${i.order_id}`}
                    className="nums font-semibold text-brand-700 hover:underline"
                  >
                    {i.order_number}
                  </Link>
                  , {lagosDateTime(i.created_at)}
                </p>
              </div>
              {i.note && <p className="[overflow-wrap:anywhere]">“{i.note}”</p>}
              <div className="flex flex-wrap gap-2">
                <IssueSolved issueId={i.id} />
                <ButtonLink href={`/admin/orders/${i.order_id}`} variant="secondary" size="sm">
                  Phone numbers and the order
                </ButtonLink>
                {i.assignment_id && i.assignment_status === 'accepted' && (
                  <AnotherRider assignmentId={i.assignment_id} />
                )}
              </div>
              {ON_THE_ROAD.includes(i.order_status) && (
                <p className="text-sm text-muted">
                  Can the rider not finish at all? Open the order and use “A problem on the road”.
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  )
}
