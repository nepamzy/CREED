import Link from '@/components/ui/link'
import { cn } from '@/components/ui/cn'
import { Icon } from '@/components/ui/icons'
import { amount } from '@/lib/amount'
import { formatNaira } from '@/lib/money'
import { percentOff } from '@/lib/shop-text'
import type { ProductCard } from '@/server/modules/shop/types'
import { AddButton } from './add-button'
import { HeartButton } from './heart-button'
import { ProductImage } from './photo'
import { Price } from './price'

/** What delivery costs to the visitor's area. Nothing is shown before an area is chosen: a guess would be wrong. */
function Delivery({ p }: { p: ProductCard }) {
  const free = p.delivery_kobo === 0
  if (p.too_far) return <p className="mt-1 text-sm text-muted">Collect at the shop</p>
  if (p.delivery_kobo === null) return null
  return (
    <p className="mt-1 flex items-center gap-1.5 text-sm font-semibold text-leaf-600">
      <Icon name="bike" size={17} className="shrink-0" />
      {free ? 'Free delivery' : `${formatNaira(p.delivery_kobo)} delivery`}
    </p>
  )
}

/** One item in a list: photo, price, shop and what delivery costs. The whole tile opens the item. */
export function ProductTile({
  p,
  saved = false,
  eager,
  hideShop,
  sizes = '(min-width: 1280px) 220px, (min-width: 768px) 24vw, 46vw',
}: {
  p: ProductCard
  saved?: boolean
  eager?: boolean
  hideShop?: boolean
  sizes?: string
}) {
  const href = `/products/${p.id}${p.sponsored ? `?b=${p.sponsored}` : ''}`
  const off = percentOff(p.regular_kobo, p.price_kobo)
  // a food shop only takes orders while it is open; other shops take them at any time
  const shut = p.food && !p.open_now
  return (
    <article className="relative flex min-w-0 flex-col">
      <div className="relative aspect-square overflow-hidden rounded-[1.125rem] bg-neutral-100">
        <ProductImage
          id={p.id}
          photo={p.photo}
          sizes={sizes}
          eager={eager}
          className={cn(!p.available && 'opacity-55')}
        />
        {off >= 5 && (
          <span className="deal-tag absolute left-0 top-2.5 text-sm">
            <span className="sr-only">Deal: </span>-{off}%
          </span>
        )}
        {!p.available ? (
          <span className="absolute inset-x-2 bottom-2 rounded-xl bg-ink px-3 py-2 text-center text-sm font-bold text-white">
            Sold out
          </span>
        ) : shut ? (
          <span className="absolute bottom-2 left-2 rounded-xl bg-ink/90 px-2.5 py-1.5 text-xs font-bold text-white">
            Closed now
          </span>
        ) : null}
        <HeartButton
          product={p.id}
          name={p.name}
          saved={saved}
          className="absolute right-2 top-2"
        />
        {p.available && (
          <AddButton
            product={p.id}
            name={p.name}
            href={href}
            needsChoice={p.needs_choice}
            boost={p.sponsored}
          />
        )}
      </div>
      <h3 className="mt-2.5 line-clamp-2 text-[0.97rem] font-medium leading-snug">
        <Link href={href} className="after:absolute after:inset-0 after:content-['']">
          {p.name}
        </Link>
      </h3>
      <Price
        kobo={p.price_kobo}
        from={p.from}
        was={p.regular_kobo}
        unit={p.unit}
        className="mt-1"
      />
      {!hideShop && (
        <p className="mt-0.5 truncate text-sm text-muted">
          {p.shop}
          {p.sponsored && (
            <span className="ml-1.5 rounded bg-neutral-100 px-1.5 py-0.5 text-xs">Sponsored</span>
          )}
        </p>
      )}
      <Delivery p={p} />
      {p.stock_left !== null && p.available ? (
        <p className="mt-0.5 text-sm font-semibold text-brand-700">
          Only {amount(p.stock_left)} left
        </p>
      ) : p.bulk ? (
        <p className="mt-0.5 text-sm text-muted">
          {formatNaira(p.bulk.unit_price_kobo)} each from {p.bulk.min_qty}
        </p>
      ) : null}
    </article>
  )
}

export function ProductGrid({
  items,
  saved,
  eager = 0,
  hideShop,
  className,
}: {
  items: ProductCard[]
  saved?: Set<string>
  /** How many photos at the top are fetched straight away. */
  eager?: number
  hideShop?: boolean
  className?: string
}) {
  return (
    <ul
      className={cn(
        'grid grid-cols-2 gap-x-3 gap-y-6 sm:grid-cols-3 sm:gap-x-4 lg:grid-cols-4 lg:gap-y-8 xl:grid-cols-5',
        className,
      )}
    >
      {items.map((p, i) => (
        <li key={p.id} className="min-w-0">
          <ProductTile p={p} saved={saved?.has(p.id)} eager={i < eager} hideShop={hideShop} />
        </li>
      ))}
    </ul>
  )
}

/** Items in one row that slides sideways, on every screen size. */
export function ProductRow({ items, saved }: { items: ProductCard[]; saved?: Set<string> }) {
  return (
    <ul className="slide-row -mx-4 auto-cols-[43%] gap-3 px-4 pb-1 sm:auto-cols-[28%] sm:gap-4 lg:auto-cols-[18.4%]">
      {items.map((p) => (
        <li key={p.id} className="min-w-0">
          <ProductTile p={p} saved={saved?.has(p.id)} />
        </li>
      ))}
    </ul>
  )
}
