import type { Metadata } from 'next'
import { AreaPicker } from '@/components/shop/area-picker'
import { ProductGrid } from '@/components/shop/product-tile'
import { Wrap } from '@/components/shells/store-shell'
import { ButtonLink } from '@/components/ui/button'
import { Pager } from '@/components/ui/pager'
import { EmptyState, ErrorState } from '@/components/ui/states'
import { currentArea } from '@/server/modules/location/areas'
import { parseFilters } from '@/server/modules/shop/filters'
import { browse, listAreas, savedIds } from '@/server/modules/shop/queries'

export const metadata: Metadata = {
  title: 'Deals in Kaduna today',
  description: 'Items with a lower price for a short time, from shops across Kaduna.',
  alternates: { canonical: '/deals' },
}

export default async function DealsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const { page: raw } = await searchParams
  const f = { ...parseFilters({ page: raw }), deals: '1' as const }
  const [area, areas, saved] = await Promise.all([currentArea(), listAreas(), savedIds()])
  const page = await browse(f, area?.id ?? null)
  return (
    <>
      <div className="relative">
        <div aria-hidden="true" className="zig-bottom absolute inset-0 bg-cuke-400" />
        <Wrap className="relative pb-11 pt-7 lg:pb-16 lg:pt-14">
          <h1 className="max-w-[16ch] text-3xl font-extrabold leading-[1.1] sm:text-5xl">
            Lower prices, for a short time.
          </h1>
          <p className="mt-3 max-w-[46ch] text-[1.05rem]">
            Every deal is cheaper than the price the shop was asking before. When the time is up,
            the old price comes back.
          </p>
        </Wrap>
      </div>
      <Wrap className="pt-6">
        <div className="mb-5 text-muted">
          {area ? `With delivery prices to ${area.name}. ` : 'See what delivery costs. '}
          <AreaPicker areas={areas} current={area} look="link" />
        </div>
        {!page ? (
          <ErrorState title="We could not load the deals" />
        ) : page.items.length === 0 ? (
          <EmptyState
            title="No deals right now"
            icon="ticket"
            action={<ButtonLink href="/products">See all items</ButtonLink>}
          >
            Shops add new ones all the time. Save the things you like and we tell you when the price
            drops.
          </EmptyState>
        ) : (
          <>
            <ProductGrid items={page.items} saved={saved} eager={4} />
            <Pager basePath="/deals" page={f.page} hasMore={page.more} />
          </>
        )}
      </Wrap>
    </>
  )
}
