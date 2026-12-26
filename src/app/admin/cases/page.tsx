import type { Metadata } from 'next'
import Link from '@/components/ui/link'
import { Badge } from '@/components/ui/badge'
import { PageHeader } from '@/components/ui/card'
import { DataTable } from '@/components/ui/data-table'
import { LinkTabs, SearchBar } from '@/components/ui/list-controls'
import { Pager } from '@/components/ui/pager'
import { EmptyState } from '@/components/ui/states'
import { caseDecision, caseTone, caseType } from '@/lib/case-words'
import { lagosDateTime } from '@/lib/time'
import { pageParam } from '@/server/modules/engagement/queries'
import { STAFF_PAGE, staffListCases } from '@/server/modules/support/queries'

export const metadata: Metadata = { title: 'Reports' }

const TABS = [
  ['open', 'New'],
  ['under_review', 'Being checked'],
  ['decided', 'Answered'],
  ['closed', 'Closed'],
  ['all', 'All'],
] as const
const NOW: Record<string, string> = Object.fromEntries(TABS)

export default async function Reports({
  searchParams,
}: {
  searchParams: Promise<{ show?: string; q?: string; page?: string }>
}) {
  const sp = await searchParams
  const q = (sp.q ?? '').trim().slice(0, 40)
  const tab = TABS.find(([k]) => k === sp.show)?.[0] ?? (q ? 'all' : 'open')
  const page = pageParam(sp.page)
  const rows = await staffListCases(tab === 'all' ? undefined : tab, page, q)
  return (
    <>
      <PageHeader
        title="Reports"
        subtitle="What customers say went wrong. Nothing is decided by itself: you read it and answer."
      />
      <LinkTabs
        label="Reports"
        active={tab}
        tabs={TABS.map(([k, l]) => ({ key: k, label: l, href: `/admin/cases?show=${k}` }))}
      />
      <SearchBar
        action="/admin/cases"
        q={q}
        label="Find a report"
        placeholder="Number of the order or the report"
        hidden={{ show: sp.show ? tab : undefined }}
      />
      <DataTable
        caption="Reports"
        rows={rows}
        rowKey={(c) => c.id}
        empty={
          <EmptyState title={tab === 'open' ? 'No new reports' : 'Nothing here'} icon="clipboard">
            {tab === 'open'
              ? 'When a customer has a problem with an order, it shows here.'
              : undefined}
          </EmptyState>
        }
        columns={[
          {
            header: 'Report',
            cell: (c) => (
              <>
                <Link
                  href={`/admin/cases/${c.id}`}
                  className="font-bold text-brand-700 hover:underline"
                >
                  {caseType(c.case_type)}
                </Link>
                <span className="nums block text-sm text-muted">{c.case_no}</span>
              </>
            ),
          },
          { header: 'Order', cell: (c) => <span className="nums">{c.order_number}</span> },
          { header: 'Sent', cell: (c) => lagosDateTime(c.created_at) },
          {
            header: 'Now',
            cell: (c) => <Badge tone={caseTone(c.status)}>{NOW[c.status] ?? c.status}</Badge>,
          },
          { header: 'Answer', cell: (c) => (c.decision ? caseDecision(c.decision) : '') },
        ]}
      />
      <Pager
        basePath="/admin/cases"
        page={page}
        hasMore={rows.length === STAFF_PAGE}
        params={{ q: q || undefined, show: sp.show ? tab : undefined }}
      />
    </>
  )
}
