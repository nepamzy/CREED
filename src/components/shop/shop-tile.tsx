import Link from '@/components/ui/link'
import { cn } from '@/components/ui/cn'
import { Icon } from '@/components/ui/icons'
import { formatNaira } from '@/lib/money'
import { opensAt, stars } from '@/lib/shop-text'
import type { ShopCard } from '@/server/modules/shop/types'
import { ProductImage } from './photo'

/** A shop's letter on a colour of its own, always the same for the same shop. */
export function ShopInitial({
  name,
  size = 'md',
  className,
}: {
  name: string
  size?: 'md' | 'lg'
  className?: string
}) {
  const looks = [
    'bg-brand-700 text-cuke-400',
    'bg-ink text-cuke-400',
    'bg-cuke-400 text-ink',
    'bg-leaf-600 text-white',
    'bg-brand-900 text-white',
  ]
  const n = [...name].reduce((h, c) => (h * 31 + c.codePointAt(0)!) % 997, 7)
  return (
    <span
      aria-hidden="true"
      className={cn(
        'display grid shrink-0 place-items-center',
        size === 'lg' ? 'size-16 rounded-[1.25rem] text-2xl' : 'size-12 rounded-2xl text-lg',
        looks[n % looks.length],
        className,
      )}
    >
      {name.trim().charAt(0).toUpperCase()}
    </span>
  )
}

export function OpenState({
  s,
  className,
}: {
  s: Pick<ShopCard, 'open_now' | 'opens_at' | 'away'>
  className?: string
}) {
  return (
    <span
      className={cn(
        'font-semibold',
        s.open_now && !s.away ? 'text-leaf-600' : 'text-muted',
        className,
      )}
    >
      {s.away ? 'Taking a break' : s.open_now ? 'Open now' : opensAt(s.opens_at)}
    </span>
  )
}

export function Rating({
  tenths,
  count,
  className,
}: {
  tenths: number | null
  count: number
  className?: string
}) {
  if (!tenths || count === 0) return null
  return (
    <span className={cn('inline-flex items-center gap-1', className)}>
      <Icon name="star" size={16} fill="currentColor" strokeWidth={1.4} className="text-star" />
      <b className="font-bold">{stars(tenths)}</b>
      <span className="text-muted">({count})</span>
      <span className="sr-only">out of 5, from {count} buyers</span>
    </span>
  )
}

/** One shop in a list: its banner, or else three things it sells, then who it is, whether it is open and what delivery costs. */
export function ShopTile({ s }: { s: ShopCard }) {
  return (
    <article className="relative flex h-full flex-col overflow-hidden rounded-[var(--radius-card)] border border-line bg-card">
      {s.banner ? (
        // the shop's own picture, whole: the card takes its shape. Only a very tall one is stopped, and still shows all of itself
        // eslint-disable-next-line @next/next/no-img-element -- the banner route already makes the right size and format
        <img
          src={`/api/vendors/${s.slug}/banner?v=${s.banner}&w=600`}
          srcSet={[400, 600, 900]
            .map((w) => `/api/vendors/${s.slug}/banner?v=${s.banner}&w=${w} ${w}w`)
            .join(', ')}
          sizes="(min-width: 1024px) 560px, (min-width: 640px) 50vw, 100vw"
          alt=""
          loading="lazy"
          className="h-auto max-h-80 w-full bg-brand-50 object-contain"
        />
      ) : (
        <div className="grid h-28 grid-cols-3 gap-0.5 bg-brand-50 sm:h-32">
          {s.photos.length > 0 ? (
            s.photos.map((f) => (
              <span
                key={f.id}
                className={cn(
                  'overflow-hidden',
                  s.photos.length === 1 && 'col-span-3',
                  s.photos.length === 2 && 'last:col-span-2',
                )}
              >
                <ProductImage id={f.id} photo={f.photo} sizes="(min-width: 768px) 160px, 33vw" />
              </span>
            ))
          ) : (
            <span className="col-span-3 grid place-items-center text-brand-200">
              <Icon name="store" size={40} strokeWidth={1.4} />
            </span>
          )}
        </div>
      )}
      <div className="flex flex-1 gap-3 p-3.5">
        {/* the letter sits on the edge of the item photos, but never on a banner: nothing may cover it */}
        <ShopInitial name={s.name} className={cn(!s.banner && '-mt-9 border-[3px] border-white')} />
        <div className="min-w-0 flex-1">
          <h3 className="truncate font-bold">
            <Link
              href={`/vendors/${s.slug}`}
              className="after:absolute after:inset-0 after:content-['']"
            >
              {s.name}
            </Link>
          </h3>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-2.5 text-sm">
            <span className="truncate text-muted">{s.area ?? s.category_name}</span>
            <OpenState s={s} />
            <Rating tenths={s.rating_tenths} count={s.rating_count} />
          </p>
          {s.delivery_kobo !== null && !s.too_far && (
            <p className="mt-1 flex items-center gap-1.5 text-sm font-semibold text-leaf-600">
              <Icon name="bike" size={17} />
              {s.delivery_kobo === 0 ? 'Free delivery' : `${formatNaira(s.delivery_kobo)} delivery`}
            </p>
          )}
        </div>
      </div>
    </article>
  )
}
