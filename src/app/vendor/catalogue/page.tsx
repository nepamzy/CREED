import type { Metadata } from 'next'
import Link, { Form } from '@/components/ui/link'
import { ProductImage } from '@/components/shop/photo'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { ButtonLink } from '@/components/ui/button'
import { PageHeader } from '@/components/ui/card'
import { cn } from '@/components/ui/cn'
import { control } from '@/components/ui/fields'
import { Icon } from '@/components/ui/icons'
import { Pager } from '@/components/ui/pager'
import { EmptyState, ErrorState } from '@/components/ui/states'
import { ItemSwitch } from '@/components/vendor/item-switch'
import { amount } from '@/lib/amount'
import { formatNaira } from '@/lib/money'
import { endsIn, percentOff } from '@/lib/shop-text'
import {
  ITEM_VIEWS,
  shopItems,
  type ItemView,
  type ShopItemRow,
} from '@/server/modules/vendors-and-catalogue/shop-desk'
import { getMyVendor } from '@/server/modules/vendors-and-catalogue/vendor-queries'

export const metadata: Metadata = { title: 'Items' }

const VIEWS: Record<ItemView, { label: string; none: string }> = {
  all: { label: 'All', none: 'Nothing on sale yet' },
  deals: { label: 'On deal', none: 'No deal is running' },
  gone: { label: 'Not on sale', none: 'Everything is on sale' },
  photo: { label: 'Without a photo', none: 'Every item has a photo' },
}

function Row({ i }: { i: ShopItemRow }) {
  const deal = i.deal_kobo !== null && i.deal_ends_at !== null
  const gone = i.stock === 0
  const facts = [
    i.kinds > 0 && `${i.kinds} kinds`,
    i.sold > 0 && `${i.sold} sold`,
    i.saved > 0 && `${i.saved} saved it`,
    i.stock !== null && i.stock > 0 && `${amount(i.stock)} left`,
  ].filter(Boolean)
  return (
    <li className="relative flex items-center gap-3.5 border-line px-3.5 py-3 not-first:border-t sm:px-4">
      <span
        className={cn('size-18 shrink-0 overflow-hidden rounded-2xl', !i.available && 'opacity-50')}
      >
        <ProductImage id={i.id} photo={i.photo} sizes="72px" />
      </span>
      <div className="min-w-0 flex-1">
        <Link
          href={`/vendor/catalogue/${i.id}`}
          className="font-bold leading-snug [overflow-wrap:anywhere] after:absolute after:inset-0 hover:underline"
        >
          {i.name}
        </Link>
        <p className="flex flex-wrap items-baseline gap-x-2">
          {i.from && <span className="text-sm">from</span>}
          <span className="display nums font-bold">{formatNaira(i.deal_kobo ?? i.price_kobo)}</span>
          {deal && (
            <>
              <s className="nums text-sm text-muted">{formatNaira(i.price_kobo)}</s>
              <span className="text-sm font-bold text-brand-700">
                {percentOff(i.price_kobo, i.deal_kobo!)}% off
              </span>
              <span className="text-sm text-muted">{endsIn(i.deal_ends_at)}</span>
            </>
          )}
          {i.unit && !deal && <span className="text-sm text-muted">per {i.unit}</span>}
        </p>
        {facts.length > 0 && <p className="nums text-sm text-muted">{facts.join(', ')}</p>}
        <p className="flex flex-wrap gap-1.5 empty:hidden">
          {gone && <Badge tone="danger">Sold out</Badge>}
          {!i.photo && <Badge tone="warning">No photo</Badge>}
          {i.sponsored_until && <Badge tone="brand">Sponsored</Badge>}
        </p>
      </div>
      <span className="relative z-10">
        <ItemSwitch id={i.id} name={i.name} on={i.available} />
      </span>
    </li>
  )
}

export default async function ShopItems({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; show?: string; page?: string; removed?: string }>
}) {
  const p = await searchParams
  const q = String(p.q ?? '').slice(0, 60)
  const show = (ITEM_VIEWS as readonly string[]).includes(p.show ?? '')
    ? (p.show as ItemView)
    : 'all'
  const n = Number(p.page)
  const page = Number.isInteger(n) && n >= 1 ? n : 1
  const vendor = await getMyVendor()
  const found = vendor ? await shopItems(vendor.id, { search: q, show, page }) : null
  const href = (v: ItemView) => {
    const s = new URLSearchParams()
    if (v !== 'all') s.set('show', v)
    if (q) s.set('q', q)
    return `/vendor/catalogue${s.size ? `?${s}` : ''}`
  }
  return (
    <>
      <PageHeader
        title="Items"
        actions={
          <>
            <ButtonLink href="/vendor/catalogue/quick-add" variant="secondary">
              <Icon name="clipboard" size={20} /> Add from our list
            </ButtonLink>
            <ButtonLink href="/vendor/catalogue/new">
              <Icon name="plus" size={20} /> Add an item
            </ButtonLink>
          </>
        }
      />
      {p.removed && (
        <Alert tone="success" plain className="mb-5">
          The item is removed. Customers no longer see it.
        </Alert>
      )}
      {!found ? (
        <ErrorState title="We could not load your items">Reload the page in a moment.</ErrorState>
      ) : found.counts.all === 0 ? (
        <EmptyState
          icon="bag"
          title="Your shop is empty"
          action={<ButtonLink href="/vendor/catalogue/new">Add your first item</ButtonLink>}
        >
          A photo, a name and a price are enough. In a hurry? Tick what you sell in our list and
          type only the prices.
        </EmptyState>
      ) : (
        <>
          <div className="mb-4 flex flex-wrap items-center gap-3">
            <Form action="/vendor/catalogue" className="flex min-w-0 grow gap-2 sm:max-w-sm">
              {show !== 'all' && <input type="hidden" name="show" value={show} />}
              <input
                type="search"
                name="q"
                defaultValue={q}
                aria-label="Search your items"
                placeholder="Search your items"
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
            <nav
              aria-label="Which items"
              className="slide-row -mx-4 flex gap-2 px-4 sm:mx-0 sm:px-0"
            >
              {ITEM_VIEWS.map((v) => (
                <Link
                  key={v}
                  href={href(v)}
                  aria-current={show === v ? 'page' : undefined}
                  className={cn(
                    'inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full px-4 font-semibold whitespace-nowrap',
                    show === v
                      ? 'bg-ink text-white'
                      : 'bg-card inset-ring-[1.5px] inset-ring-line hover:bg-surface',
                  )}
                >
                  {VIEWS[v].label}
                  <span className={cn('nums', show === v ? 'text-cuke-400' : 'text-muted')}>
                    {found.counts[v]}
                  </span>
                </Link>
              ))}
            </nav>
          </div>
          {found.rows.length === 0 ? (
            <EmptyState
              icon="search"
              title={q ? `Nothing found for “${q}”` : VIEWS[show].none}
              action={<ButtonLink href="/vendor/catalogue">Show all items</ButtonLink>}
            />
          ) : (
            <ul className="overflow-hidden rounded-[1.35rem] border border-line bg-card">
              {found.rows.map((i) => (
                <Row key={i.id} i={i} />
              ))}
            </ul>
          )}
          <Pager
            basePath="/vendor/catalogue"
            page={page}
            hasMore={page * 40 < found.found}
            params={{ q: q || undefined, show: show === 'all' ? undefined : show }}
          />
        </>
      )}
    </>
  )
}
