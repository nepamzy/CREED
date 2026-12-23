import type { Metadata } from 'next'
import { ReviewDecision, ShowReview } from '@/components/admin/support-forms'
import { Badge } from '@/components/ui/badge'
import { PageHeader } from '@/components/ui/card'
import { Icon } from '@/components/ui/icons'
import { LinkTabs } from '@/components/ui/list-controls'
import { Pager } from '@/components/ui/pager'
import { EmptyState } from '@/components/ui/states'
import { lagosDateTime } from '@/lib/time'
import { PAGE_SIZE, listReviewReports, pageParam } from '@/server/modules/engagement/queries'
import { checkAccess } from '@/server/modules/identity-and-access/guard'

export const metadata: Metadata = { title: 'Reported reviews' }

const TABS = [
  ['open', 'Waiting'],
  ['upheld', 'Hidden'],
  ['dismissed', 'Left as they are'],
] as const
const WHY: Record<string, string> = {
  spam: 'It is advertising or spam',
  abusive: 'It insults someone',
  abuse: 'It insults someone',
  private_information: 'It shows private details',
  privacy: 'It shows private details',
  false: 'It is not true',
  fake: 'It is not true',
  not_relevant: 'It is not about the order',
  other: 'Something else',
}

export default async function ReviewReports({
  searchParams,
}: {
  searchParams: Promise<{ show?: string; page?: string }>
}) {
  const sp = await searchParams
  const tab = TABS.find(([k]) => k === sp.show)?.[0] ?? 'open'
  const page = pageParam(sp.page)
  const [{ rows }, { who }] = await Promise.all([
    listReviewReports(tab, page),
    checkAccess({ roles: ['platform_admin', 'support_agent'], aal: 'aal2' }),
  ])
  const admin = who.roles.includes('platform_admin')
  return (
    <>
      <PageHeader
        title="Reported reviews"
        subtitle="Someone says that a review should not be there. You decide."
      />
      <LinkTabs
        label="Reported reviews"
        active={tab}
        tabs={TABS.map(([k, l]) => ({ key: k, label: l, href: `/admin/reviews?show=${k}` }))}
      />
      {rows.length === 0 ? (
        <EmptyState title={tab === 'open' ? 'Nothing is waiting' : 'Nothing here'} icon="star" />
      ) : (
        <ul className="grid grid-cols-1 gap-4">
          {rows.map((r) => (
            <li
              key={r.id}
              className="space-y-3 rounded-[1.35rem] border border-line bg-card p-4 sm:p-5"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="font-bold">{r.vendor}</p>
                  <p className="flex gap-0.5 text-star">
                    <span className="sr-only">{r.rating} of 5 stars</span>
                    {Array.from({ length: r.rating }, (_, i) => (
                      <Icon key={i} name="star" size={18} />
                    ))}
                  </p>
                </div>
                {r.review_status === 'hidden' && <Badge tone="danger">Hidden</Badge>}
              </div>
              <p className="text-lg [overflow-wrap:anywhere]">
                {r.comment ?? <span className="text-muted">Only stars, no words.</span>}
              </p>
              <p className="text-sm text-muted">
                Reported on {lagosDateTime(r.created_at)}.{' '}
                {WHY[r.reason] ?? r.reason.replaceAll('_', ' ')}
                {r.note ? `: ${r.note}` : '.'}
              </p>
              {r.resolution_reason && (
                <p className="text-sm text-muted">Your answer: {r.resolution_reason}</p>
              )}
              {r.status === 'open' && <ReviewDecision reportId={r.id} />}
              {admin && r.status !== 'open' && r.review_status === 'hidden' && (
                <ShowReview reviewId={r.review_id} />
              )}
            </li>
          ))}
        </ul>
      )}
      <Pager
        basePath="/admin/reviews"
        page={page}
        hasMore={rows.length === PAGE_SIZE}
        params={{ show: tab === 'open' ? undefined : tab }}
      />
    </>
  )
}
