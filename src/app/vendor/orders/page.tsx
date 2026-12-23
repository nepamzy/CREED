import type { Metadata } from 'next'
import Form from 'next/form'
import Link from 'next/link'
import { AutoRefresh } from '@/components/domain/auto-refresh'
import { ButtonLink } from '@/components/ui/button'
import { PageHeader } from '@/components/ui/card'
import { cn } from '@/components/ui/cn'
import { control } from '@/components/ui/fields'
import { Icon } from '@/components/ui/icons'
import { Pager } from '@/components/ui/pager'
import { EmptyState, ErrorState } from '@/components/ui/states'
import { OrderCard } from '@/components/vendor/order-card'
import { NewOrderChime } from '@/components/vendor/order-steps'
import { SHOP_GROUPS, shopStage } from '@/lib/shop-order'
import { pageStamp } from '@/server/modules/engagement/queries'
import { getDestination, type Destination } from '@/server/modules/orders-and-state-machine/queries'
import { shopOrders, type ShopOrder } from '@/server/modules/vendors-and-catalogue/shop-desk'
import { getMyVendor, listRiderTeam } from '@/server/modules/vendors-and-catalogue/vendor-queries'

export const metadata: Metadata = { title: 'Orders' }

/**
 * What still needs something: new orders first, then the oldest, sixty on a page. Finished orders are on the second tab.
 * The bell rings for every new order, whatever page is open.
 */
export default async function ShopOrders({
  searchParams,
}: {
  searchParams: Promise<{ view?: string; page?: string; q?: string }>
}) {
  const p = await searchParams
  const view = p.view === 'done' ? 'done' : 'open'
  const q = String(p.q ?? '').slice(0, 60)
  const n = Number(p.page)
  const page = Number.isInteger(n) && n >= 1 ? n : 1
  const vendor = await getMyVendor()
  const [stamp, found, riders] = await Promise.all([
    vendor && view === 'open' ? pageStamp('shop', vendor.id) : null,
    vendor ? shopOrders(vendor.id, view, page, q) : null,
    vendor ? listRiderTeam(vendor.id) : [],
  ])
  const rows = found?.rows ?? []
  // the full address is only for a shop that delivers itself, and only while the order is on its way
  const own = rows.filter((o) => view === 'open' && o.delivery_by === 'shop' && o.area)
  const places = new Map<string, Destination | null>(
    await Promise.all(own.map(async (o) => [o.id, await getDestination(o.id)] as const)),
  )
  const card = (o: ShopOrder) => (
    <OrderCard key={o.id} o={o} riders={riders} to={places.get(o.id) ?? null} />
  )
  const groups = SHOP_GROUPS.map((g) => ({
    ...g,
    rows: rows.filter((o) => shopStage(o).group === g.id),
  })).filter((g) => g.rows.length > 0)
  return (
    <>
      {vendor && view === 'open' && <AutoRefresh page="shop" id={vendor.id} stamp={stamp} />}
      {view === 'open' && !q && <NewOrderChime ids={found?.new_ids ?? []} />}
      <PageHeader title="Orders" />
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <nav aria-label="Which orders" className="flex rounded-full bg-neutral-100 p-1">
          {(
            [
              ['open', 'To do', '/vendor/orders'],
              ['done', 'Finished', '/vendor/orders?view=done'],
            ] as const
          ).map(([id, label, href]) => (
            <Link
              key={id}
              href={href}
              aria-current={view === id ? 'page' : undefined}
              className={cn(
                'inline-flex min-h-11 items-center rounded-full px-5 font-bold',
                view === id ? 'bg-card text-brand-700 inset-ring inset-ring-line' : 'text-muted',
              )}
            >
              {label}
            </Link>
          ))}
        </nav>
        <Form action="/vendor/orders" className="flex min-w-0 grow gap-2 sm:max-w-sm">
          {view === 'done' && <input type="hidden" name="view" value="done" />}
          <input
            type="search"
            name="q"
            defaultValue={q}
            aria-label="Search your orders"
            placeholder="Order number or item"
            className={cn(control, 'min-h-12 py-2')}
          />
          <button
            type="submit"
            aria-label="Search"
            className="grid size-12 shrink-0 place-items-center rounded-[var(--radius-control)] bg-brand-700 text-white hover:bg-brand-800"
          >
            <Icon name="search" size={22} />
          </button>
        </Form>
      </div>

      {!found ? (
        <ErrorState title="We could not load your orders">Reload the page in a moment.</ErrorState>
      ) : rows.length === 0 ? (
        <EmptyState
          icon="clipboard"
          title={
            q
              ? `Nothing found for “${q}”`
              : view === 'open'
                ? 'Nothing to do'
                : 'No finished orders yet'
          }
          action={
            q ? (
              <ButtonLink href={view === 'done' ? '/vendor/orders?view=done' : '/vendor/orders'}>
                Show all orders
              </ButtonLink>
            ) : (
              <ButtonLink href="/vendor/promote">Bring customers in</ButtonLink>
            )
          }
        >
          {q
            ? 'Check the number, or search for the name of the item.'
            : 'New orders appear here by themselves, with a sound. Share your shop to get the next one.'}
        </EmptyState>
      ) : view === 'open' ? (
        <div className="space-y-9">
          {(found.more || page > 1) && !q && (
            <p className="rounded-[1.1rem] bg-warning-50 px-4 py-3 font-semibold text-warning-700">
              {found.to_do} orders still need something. New ones and the oldest come first.
            </p>
          )}
          {groups.map((g) => (
            <section key={g.id} aria-labelledby={`g-${g.id}`}>
              <h2 id={`g-${g.id}`} className="mb-3 text-xl font-bold">
                {g.title} <span className="nums text-muted">{g.rows.length}</span>
              </h2>
              <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2 2xl:grid-cols-3">
                {g.rows.map(card)}
              </div>
            </section>
          ))}
          <Pager
            basePath="/vendor/orders"
            page={page}
            hasMore={found.more}
            params={q ? { q } : {}}
          />
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2 2xl:grid-cols-3">
            {rows.map(card)}
          </div>
          <Pager
            basePath="/vendor/orders"
            page={page}
            hasMore={found.more}
            params={{ view: 'done', ...(q ? { q } : {}) }}
          />
        </>
      )}
    </>
  )
}
