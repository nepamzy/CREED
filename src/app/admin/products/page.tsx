import type { Metadata } from 'next'
import Link from '@/components/ui/link'
import { ItemVisibility } from '@/components/admin/support-forms'
import { ProductImage } from '@/components/shop/photo'
import { Badge } from '@/components/ui/badge'
import { ButtonLink } from '@/components/ui/button'
import { PageHeader } from '@/components/ui/card'
import { DataTable } from '@/components/ui/data-table'
import { LinkTabs, SearchBar } from '@/components/ui/list-controls'
import { Pager } from '@/components/ui/pager'
import { EmptyState, ErrorState } from '@/components/ui/states'
import { amount } from '@/lib/amount'
import { formatNaira } from '@/lib/money'
import {
  ADMIN_PAGE_SIZE,
  listAdminCategories,
  listProducts,
  type AdminProduct,
} from '@/server/modules/admin/queries'
import { pageParam } from '@/server/modules/engagement/queries'

export const metadata: Metadata = { title: 'Items' }

const TABS = [
  ['all', 'All'],
  ['active', 'On sale'],
  ['hidden', 'Hidden by Creed'],
  ['archived', 'Taken down by the shop'],
] as const

const state = (p: AdminProduct) =>
  p.status === 'hidden' ? (
    <Badge tone="danger">Hidden by Creed</Badge>
  ) : p.status === 'archived' ? (
    <Badge tone="neutral">Taken down</Badge>
  ) : p.vendor_status !== 'approved' ? (
    <Badge tone="neutral">The shop is not open</Badge>
  ) : !p.is_available || p.stock_quantity === 0 ? (
    <Badge tone="warning">Sold out</Badge>
  ) : (
    <Badge tone="success">On sale</Badge>
  )

export default async function Items({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; show?: string; page?: string }>
}) {
  const sp = await searchParams
  const q = (sp.q ?? '').trim().slice(0, 60)
  const tab = TABS.find(([k]) => k === sp.show)?.[0] ?? 'all'
  const page = pageParam(sp.page)
  const [found, categories] = await Promise.all([
    listProducts(q, tab === 'all' ? null : tab, page),
    listAdminCategories(),
  ])
  if (!found) return <ErrorState>The items could not be read.</ErrorState>
  const { rows, total } = found
  const named = new Map(categories.map((c) => [c.slug, c.name]))
  const show = tab === 'all' ? undefined : tab
  return (
    <>
      <PageHeader
        title="Items"
        subtitle={`${total.toLocaleString('en-NG')} ${total === 1 ? 'item' : 'items'} from all shops. Hide what must not be sold on Creed.`}
        actions={
          <ButtonLink href="/admin/categories" variant="secondary">
            Categories
          </ButtonLink>
        }
      />
      <LinkTabs
        label="Items"
        active={tab}
        tabs={TABS.map(([k, l]) => ({
          key: k,
          label: l,
          href: `/admin/products${k === 'all' ? '' : `?show=${k}`}`,
        }))}
      />
      <SearchBar
        action="/admin/products"
        q={q}
        label="Find an item"
        placeholder="Item or shop"
        hidden={{ show }}
      />
      <DataTable
        caption="Items"
        rows={rows}
        rowKey={(p) => p.id}
        empty={
          <EmptyState title="No items here" icon="package">
            {q ? 'Try a shorter word.' : undefined}
          </EmptyState>
        }
        columns={[
          {
            header: 'Item',
            cell: (p) => (
              <span className="flex items-center gap-3">
                <span className="relative size-12 shrink-0 overflow-hidden rounded-xl bg-surface">
                  <ProductImage id={p.id} photo={p.photo} slot={0} alt="" sizes="48px" />
                </span>
                <span className="min-w-0">
                  <Link
                    href={`/products/${p.id}`}
                    className="font-bold text-brand-700 hover:underline"
                  >
                    {p.name}
                  </Link>
                  <span className="block text-sm text-muted">
                    {(p.category && named.get(p.category)) ?? 'No category'}
                  </span>
                </span>
              </span>
            ),
          },
          {
            header: 'Shop',
            cell: (p) => (
              <Link href={`/admin/vendors/${p.vendor_id}`} className="hover:underline">
                {p.vendor_name}
              </Link>
            ),
          },
          { header: 'Price', align: 'right', cell: (p) => formatNaira(p.price_kobo) },
          {
            header: 'Left',
            align: 'right',
            cell: (p) => (p.stock_quantity === null ? 'Not counted' : amount(p.stock_quantity)),
          },
          { header: 'Now', cell: state },
          {
            header: '',
            cell: (p) =>
              p.status === 'archived' ? null : (
                <ItemVisibility productId={p.id} hidden={p.status === 'hidden'} />
              ),
          },
        ]}
      />
      <Pager
        basePath="/admin/products"
        page={page}
        hasMore={page * ADMIN_PAGE_SIZE < total}
        params={{ q: q || undefined, show }}
      />
    </>
  )
}
