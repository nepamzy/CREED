import type { Metadata } from 'next'
import Link from 'next/link'
import { AreaPicker } from '@/components/shop/area-picker'
import { Chip, Chips, FilterButton, FilterForm, SortSelect } from '@/components/shop/filters'
import { ProductGrid } from '@/components/shop/product-tile'
import { ShopInitial } from '@/components/shop/shop-tile'
import { Wrap } from '@/components/shells/store-shell'
import { ButtonLink } from '@/components/ui/button'
import { Icon } from '@/components/ui/icons'
import { Pager } from '@/components/ui/pager'
import { EmptyState, ErrorState } from '@/components/ui/states'
import { currentArea } from '@/server/modules/location/areas'
import { filterQuery, filtersOn, parseFilters } from '@/server/modules/shop/filters'
import {
  allowSearch,
  browse,
  browseShops,
  listAreas,
  listCategories,
  noteSearch,
  savedIds,
} from '@/server/modules/shop/queries'

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> }

export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  const f = parseFilters(await searchParams)
  const category = f.category
    ? (await listCategories()).find((c) => c.slug === f.category)
    : undefined
  if (f.q) return { title: `“${f.q}”`, robots: { index: false, follow: true } }
  if (category)
    return {
      title: `${category.name} in Kaduna`,
      description: `Buy ${category.name.toLowerCase()} from shops in Kaduna. See the full price with delivery before you pay.`,
      alternates: { canonical: `/products?category=${category.slug}` },
    }
  return {
    title: 'All items',
    description: 'Everything on sale from shops across Kaduna.',
    alternates: { canonical: '/products' },
  }
}

export default async function ProductsPage({ searchParams }: Props) {
  const f = parseFilters(await searchParams)
  const [area, areas, categories, saved] = await Promise.all([
    currentArea(),
    listAreas(),
    listCategories(),
    savedIds(),
  ])
  const category = categories.find((c) => c.slug === f.category)
  const searching = f.q !== ''
  const allowed = !searching || (await allowSearch())
  const [page, shops] = allowed
    ? await Promise.all([
        browse(f, area?.id ?? null),
        searching && f.page === 1
          ? browseShops({ ...f, category: undefined }, area?.id ?? null, 3)
          : null,
      ])
    : [null, null]
  if (searching && page && f.page === 1)
    noteSearch(f.q, page.close ? 0 : page.items.length, area?.id ?? null)

  const chips = categories
    .filter((c) => c.products > 0 || c.slug === f.category)
    .sort((a, b) => Number(b.slug === f.category) - Number(a.slug === f.category))
  const title = searching ? `“${f.q}”` : (category?.name ?? 'All items')
  const on = filtersOn(f)
  return (
    <Wrap className="pb-4 pt-1 lg:pt-8">
      <Chips label="Categories">
        <Chip href="/categories">
          <Icon name="grid" size={18} /> All
        </Chip>
        {chips.slice(0, 18).map((c) => (
          <Chip
            key={c.slug}
            href={`/products${filterQuery(f, { category: c.slug === f.category ? undefined : c.slug })}`}
            on={c.slug === f.category}
          >
            {c.name}
            {c.slug === f.category && <Icon name="close" size={16} label="Remove" />}
          </Chip>
        ))}
      </Chips>

      <div className="mt-5 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="min-w-0">
          <h1 className="break-words text-2xl font-bold leading-tight sm:text-3xl">{title}</h1>
          <div className="mt-1 text-muted">
            {area ? `With delivery prices to ${area.name}. ` : 'See what delivery costs. '}
            <AreaPicker areas={areas} current={area} look="link" />
          </div>
        </div>
        <div className="flex items-center gap-2">
          <div className="lg:hidden">
            <FilterButton f={f} count={on} />
          </div>
          <SortSelect f={f} />
        </div>
      </div>

      <div className="mt-5 grid gap-10 lg:grid-cols-[15rem_1fr]">
        <aside aria-label="Filters" className="hidden lg:block">
          <FilterForm key={JSON.stringify(f)} f={f} />
        </aside>
        <div className="min-w-0">
          {shops && shops.items.length > 0 && (
            <ul aria-label="Shops with this name" className="mb-6 grid gap-2.5 sm:grid-cols-2">
              {shops.items.map((s) => (
                <li key={s.id}>
                  <Link
                    href={`/vendors/${s.slug}`}
                    className="flex items-center gap-3 rounded-[1.25rem] border border-line p-3 hover:bg-surface"
                  >
                    <ShopInitial name={s.name} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-bold">{s.name}</span>
                      <span className="block truncate text-sm text-muted">
                        {[s.area, `${s.products} items`].filter(Boolean).join(', ')}
                      </span>
                    </span>
                    <Icon name="chevron-right" className="shrink-0 text-muted" />
                  </Link>
                </li>
              ))}
            </ul>
          )}

          {!allowed ? (
            <EmptyState title="That was a lot of searching" icon="clock">
              Wait a minute, then search again.
            </EmptyState>
          ) : !page ? (
            <ErrorState title="We could not load the items">
              Check your connection and try again.
            </ErrorState>
          ) : page.items.length === 0 ? (
            <EmptyState
              title={
                f.page > 1
                  ? 'There are no more items'
                  : searching
                    ? `Nobody sells “${f.q}” here yet`
                    : 'Nothing here yet'
              }
              icon="search"
              action={
                on > 0 || f.page > 1 ? (
                  <ButtonLink
                    href={`/products${filterQuery({ q: f.q, category: f.category, sort: f.sort, page: 1 })}`}
                    variant="secondary"
                  >
                    {f.page > 1 ? 'Back to the first page' : 'Clear the filters'}
                  </ButtonLink>
                ) : (
                  <ButtonLink href="/categories" variant="secondary">
                    See all categories
                  </ButtonLink>
                )
              }
            >
              {on > 0
                ? 'Your filters may be hiding something.'
                : searching
                  ? 'Try a shorter word or another spelling. We keep a list of what people look for and find shops that sell it.'
                  : 'Shops are still adding their items. Look again soon.'}
            </EmptyState>
          ) : (
            <>
              {page.close && (
                <p className="mb-4 rounded-2xl bg-surface px-4 py-3">
                  Nothing matches “{f.q}” exactly. These are close.
                </p>
              )}
              <ProductGrid
                items={page.items}
                saved={saved}
                eager={4}
                className="xl:grid-cols-4"
              />
              <Pager
                basePath="/products"
                page={f.page}
                hasMore={page.more}
                params={Object.fromEntries(
                  new URLSearchParams(filterQuery(f, { page: 1 }).slice(1)),
                )}
              />
            </>
          )}
        </div>
      </div>
    </Wrap>
  )
}
