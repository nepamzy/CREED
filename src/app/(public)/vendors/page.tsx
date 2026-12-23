import type { Metadata } from 'next'
import { AreaPicker } from '@/components/shop/area-picker'
import { Chip, Chips } from '@/components/shop/filters'
import { ShopTile } from '@/components/shop/shop-tile'
import { Wrap } from '@/components/shells/store-shell'
import { ButtonLink } from '@/components/ui/button'
import { Icon } from '@/components/ui/icons'
import { Pager } from '@/components/ui/pager'
import { EmptyState, ErrorState } from '@/components/ui/states'
import { currentArea } from '@/server/modules/location/areas'
import { filterQuery, parseFilters } from '@/server/modules/shop/filters'
import { allowSearch, browseShops, listAreas, listCategories } from '@/server/modules/shop/queries'

export const metadata: Metadata = {
  title: 'Shops in Kaduna',
  description: 'Shops across Kaduna that sell on Creed, with opening hours and delivery prices.',
  alternates: { canonical: '/vendors' },
}

export default async function ShopsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const f = parseFilters(await searchParams)
  const [area, areas, categories] = await Promise.all([
    currentArea(),
    listAreas(),
    listCategories(),
  ])
  const allowed = f.q === '' || (await allowSearch())
  const page = allowed ? await browseShops(f, area?.id ?? null) : null
  const chips = categories
    .filter((c) => c.products > 0 || c.slug === f.category)
    .sort((a, b) => Number(b.slug === f.category) - Number(a.slug === f.category))
  const to = (change: Parameters<typeof filterQuery>[1]) => `/vendors${filterQuery(f, change)}`
  return (
    <Wrap className="pb-4 pt-2 lg:pt-10">
      <h1 className="text-2xl font-bold sm:text-3xl">
        {f.q ? `Shops for “${f.q}”` : area ? `Shops near ${area.name}` : 'Shops in Kaduna'}
      </h1>
      <div className="mb-4 mt-1 text-muted">
        {area ? 'The nearest and best come first. ' : 'See which shops are near you. '}
        <AreaPicker areas={areas} current={area} look="link" />
      </div>
      <Chips label="Kind of shop">
        <Chip href={to({ open: f.open ? undefined : '1' })} on={f.open === '1'}>
          Open now {f.open === '1' && <Icon name="close" size={16} label="Remove" />}
        </Chip>
        {area && (
          <Chip
            href={to({ sort: f.sort === 'nearest' ? 'recommended' : 'nearest' })}
            on={f.sort === 'nearest'}
          >
            Nearest {f.sort === 'nearest' && <Icon name="close" size={16} label="Remove" />}
          </Chip>
        )}
        {chips.slice(0, 18).map((c) => (
          <Chip
            key={c.slug}
            href={to({ category: c.slug === f.category ? undefined : c.slug })}
            on={c.slug === f.category}
          >
            {c.name} {c.slug === f.category && <Icon name="close" size={16} label="Remove" />}
          </Chip>
        ))}
      </Chips>
      <div className="mt-6">
        {!page ? (
          <ErrorState title="We could not load the shops">
            Check your connection and try again.
          </ErrorState>
        ) : page.items.length === 0 ? (
          <EmptyState
            title={
              f.q || f.category || f.open
                ? 'No shop matches this'
                : 'The first shops are setting up'
            }
            icon="store"
            action={
              f.q || f.category || f.open ? (
                <ButtonLink href="/vendors" variant="secondary">
                  See all shops
                </ButtonLink>
              ) : (
                <ButtonLink href="/sell">Open your shop</ButtonLink>
              )
            }
          >
            {f.open ? 'They may all be closed right now.' : 'Look again soon.'}
          </EmptyState>
        ) : (
          <>
            <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {page.items.map((s) => (
                <li key={s.id}>
                  <ShopTile s={s} />
                </li>
              ))}
            </ul>
            <Pager
              basePath="/vendors"
              page={f.page}
              hasMore={page.more}
              params={Object.fromEntries(new URLSearchParams(filterQuery(f, { page: 1 }).slice(1)))}
            />
          </>
        )}
      </div>
    </Wrap>
  )
}
