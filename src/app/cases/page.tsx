import type { Metadata } from 'next'
import Link from '@/components/ui/link'
import { Badge } from '@/components/ui/badge'
import { PageHeader } from '@/components/ui/card'
import { Icon } from '@/components/ui/icons'
import { EmptyState } from '@/components/ui/states'
import { caseStatus, caseTone, caseType } from '@/lib/case-words'
import { lagosDate } from '@/lib/time'
import { listMyCases } from '@/server/modules/support/queries'

export const metadata: Metadata = { title: 'Problems reported' }

export default async function Cases() {
  const cases = await listMyCases()
  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader
        title="Problems reported"
        breadcrumbs={[{ label: 'Account', href: '/account' }, { label: 'Problems reported' }]}
      />
      {cases.length === 0 ? (
        <EmptyState title="No problems, good" icon="check-circle">
          If something is wrong with an order, open the order and tap “Something is wrong”.
        </EmptyState>
      ) : (
        <ul className="divide-y divide-line overflow-hidden rounded-[1.35rem] border border-line">
          {cases.map((c) => (
            <li key={c.id}>
              <Link
                href={`/cases/${c.id}`}
                className="flex items-center gap-3 px-4 py-4 hover:bg-surface"
              >
                <span className="min-w-0 flex-1">
                  <b className="block">{caseType(c.case_type)}</b>
                  <span className="text-sm text-muted">
                    Order {c.order_number}, {lagosDate(c.created_at)}
                  </span>
                </span>
                <Badge tone={caseTone(c.status)}>{caseStatus(c.status)}</Badge>
                <Icon name="chevron-right" size={20} className="text-muted" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
