import type { Metadata } from 'next'
import { ReviewList, ReviewSummary } from '@/components/shop/reviews'
import { Card, PageHeader } from '@/components/ui/card'
import { Pager } from '@/components/ui/pager'
import { EmptyState, ErrorState } from '@/components/ui/states'
import { pageParam } from '@/server/modules/engagement/queries'
import { shopReviews } from '@/server/modules/shop/queries'
import { getMyVendor } from '@/server/modules/vendors-and-catalogue/vendor-queries'

export const metadata: Metadata = { title: 'Reviews' }

/** The same reviews customers see on the shop's page. A shop cannot change or delete them. */
export default async function ShopReviews({
  searchParams,
}: {
  searchParams: Promise<{ page?: string }>
}) {
  const page = pageParam((await searchParams).page)
  const vendor = await getMyVendor()
  const r = vendor ? await shopReviews(vendor.slug, page) : null
  return (
    <>
      <PageHeader title="Reviews" subtitle="From people who bought from you." />
      {!r ? (
        <ErrorState title="We could not load your reviews">Reload the page in a moment.</ErrorState>
      ) : r.count === 0 ? (
        <EmptyState icon="star" title="No reviews yet">
          Customers can write one when their order is finished. A quick answer and a well-packed
          parcel bring the best ones.
        </EmptyState>
      ) : (
        <div className="max-w-3xl">
          <Card>
            <ReviewSummary tenths={r.average_tenths ?? 0} count={r.count} />
            <div className="mt-4 border-t border-line">
              <ReviewList items={r.reviews} />
            </div>
          </Card>
          <Pager basePath="/vendor/reviews" page={page} hasMore={page * 10 < r.count} />
          <p className="mt-4 text-sm text-muted">
            Is a review abusive or not about your shop? Tell us, and we look at it.
          </p>
        </div>
      )}
    </>
  )
}
