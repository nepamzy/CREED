import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { AreaPicker } from '@/components/shop/area-picker'
import { BackButton } from '@/components/shop/back-button'
import { BuyForm } from '@/components/shop/buy-form'
import { FollowButton } from '@/components/shop/follow-button'
import { Gallery } from '@/components/shop/gallery'
import { HeartButton } from '@/components/shop/heart-button'
import { JsonLd } from '@/components/shop/json-ld'
import { photoUrl } from '@/components/shop/photo'
import { Price } from '@/components/shop/price'
import { ProductGrid } from '@/components/shop/product-tile'
import { ReviewList, ReviewSummary } from '@/components/shop/reviews'
import { SectionHead } from '@/components/shop/section-head'
import { ShareButton } from '@/components/shop/share-button'
import { OpenState, ShopInitial } from '@/components/shop/shop-tile'
import { Wrap } from '@/components/shells/store-shell'
import { Breadcrumbs } from '@/components/ui/breadcrumbs'
import { Icon } from '@/components/ui/icons'
import { formatNaira } from '@/lib/money'
import { CONDITIONS, distance, endsIn, opensAt, percentOff, stars } from '@/lib/shop-text'
import { siteUrl } from '@/lib/site'
import { currentArea } from '@/server/modules/location/areas'
import {
  followState,
  getProduct,
  listAreas,
  noteBoostTap,
  savedIds,
} from '@/server/modules/shop/queries'
import type { ProductPage } from '@/server/modules/shop/types'

type Props = {
  params: Promise<{ id: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params
  const page = await getProduct(id, (await currentArea())?.id ?? null)
  if (!page) return { title: 'Item not found', robots: { index: false } }
  const { product: p, shop } = page
  const description =
    p.description?.slice(0, 160) ??
    `${p.name} for ${formatNaira(p.price_kobo)} from ${shop.name}${shop.area ? ` in ${shop.area}` : ''}. Delivered in Kaduna.`
  const image = p.photo
    ? { url: `${photoUrl(p.id, p.photo, 900)}&f=jpg`, alt: p.name }
    : { url: '/brand/share.jpg', width: 1200, height: 630, alt: 'Creed' }
  const title = `${p.name}, ${formatNaira(p.price_kobo)}`
  return {
    title,
    description,
    alternates: { canonical: `/products/${p.id}` },
    openGraph: { type: 'website', siteName: 'Creed', title, description, images: [image] },
    twitter: { card: 'summary_large_image', title, description, images: [image.url] },
  }
}

const CONDITION_URL = {
  new: 'https://schema.org/NewCondition',
  used: 'https://schema.org/UsedCondition',
  refurbished: 'https://schema.org/RefurbishedCondition',
} as const

function facts({ product: p, shop }: ProductPage) {
  const url = siteUrl()
  return {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: p.name,
    description: p.description ?? undefined,
    image: p.photo ? [`${url}${photoUrl(p.id, p.photo, 900)}&f=jpg`] : undefined,
    itemCondition: CONDITION_URL[p.condition],
    category: p.category_name ?? undefined,
    offers: {
      '@type': 'Offer',
      url: `${url}/products/${p.id}`,
      priceCurrency: 'NGN',
      price: (p.price_kobo / 100).toFixed(2),
      priceValidUntil: p.deal_ends_at?.slice(0, 10),
      availability: p.available ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
      seller: { '@type': 'Store', name: shop.name, url: `${url}/vendors/${shop.slug}` },
    },
    aggregateRating:
      p.rating_tenths && p.rating_count > 0
        ? {
            '@type': 'AggregateRating',
            ratingValue: stars(p.rating_tenths),
            reviewCount: p.rating_count,
          }
        : undefined,
  }
}

export default async function ProductPageView({ params, searchParams }: Props) {
  const [{ id }, { b }] = await Promise.all([params, searchParams])
  const [area, areas] = await Promise.all([currentArea(), listAreas()])
  const page = await getProduct(id, area?.id ?? null)
  if (!page) notFound()
  const { product: p, shop } = page
  const boost = typeof b === 'string' ? b : null
  if (boost) noteBoostTap(boost)
  const [saved, follow] = await Promise.all([savedIds(), followState(shop.id)])
  const url = `${siteUrl()}/products/${p.id}`
  const off = percentOff(p.regular_kobo, p.price_kobo)
  const left = endsIn(p.deal_ends_at)
  const shut = shop.away || (shop.food && !shop.open_now)
  const shots = [...(p.photo ? [{ slot: 0, photo: p.photo }] : []), ...p.photos]
  return (
    <div className="product-page">
      <JsonLd data={facts(page)} />
      <Wrap className="max-md:px-0 md:pt-6">
        <div className="hidden md:block">
          <Breadcrumbs
            items={[
              { label: 'Home', href: '/' },
              ...(p.category && p.category_name
                ? [{ label: p.category_name, href: `/products?category=${p.category}` }]
                : [{ label: 'Items', href: '/products' }]),
              { label: p.name },
            ]}
          />
        </div>
        <div className="grid grid-cols-1 gap-x-12 md:grid-cols-2">
          <div className="relative md:sticky md:top-34 md:self-start">
            <Gallery id={p.id} name={p.name} shots={shots} />
            <div className="absolute inset-x-3 top-3 flex justify-between md:hidden">
              <BackButton />
              <div className="flex gap-2">
                <ShareButton url={url} title={p.name} text={`${p.name} on Creed`} />
                <HeartButton
                  product={p.id}
                  name={p.name}
                  saved={saved.has(p.id)}
                  big
                  className="relative"
                />
              </div>
            </div>
            {off >= 5 && (
              <span className="deal-tag absolute left-0 top-18 text-2xl md:top-5">
                <span className="sr-only">Deal: </span>-{off}%
              </span>
            )}
          </div>

          <div className="px-4 pt-5 md:px-0 md:pt-0">
            <div className="flex items-start justify-between gap-4">
              <h1 className="font-sans text-[1.4rem] font-bold leading-snug tracking-normal sm:text-3xl">
                {p.name}
              </h1>
              <div className="hidden shrink-0 gap-2 md:flex">
                <ShareButton
                  url={url}
                  title={p.name}
                  text={`${p.name} on Creed`}
                  className="bg-surface"
                />
                <HeartButton
                  product={p.id}
                  name={p.name}
                  saved={saved.has(p.id)}
                  big
                  className="relative bg-surface"
                />
              </div>
            </div>
            <Price
              kobo={p.price_kobo}
              was={p.regular_kobo}
              unit={p.unit}
              size="xl"
              className="mt-2"
            />
            {off > 0 && p.regular_kobo && (
              <p className="mt-1 font-semibold text-leaf-600">
                You save {formatNaira(p.regular_kobo - p.price_kobo)}.{left && ` ${left}.`}
              </p>
            )}
            <p className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1">
              {p.rating_tenths !== null && p.rating_count > 0 && (
                <a href="#reviews" className="inline-flex items-center gap-1.5 hover:underline">
                  <Icon
                    name="star"
                    size={18}
                    strokeWidth={1.4}
                    fill="currentColor"
                    className="text-star"
                  />
                  <b>{stars(p.rating_tenths)}</b> from {p.rating_count}{' '}
                  {p.rating_count === 1 ? 'buyer' : 'buyers'}
                </a>
              )}
              {p.sold !== null && <span className="text-muted">{p.sold} sold</span>}
              {p.condition !== 'new' && (
                <span className="rounded-full bg-neutral-100 px-3 py-0.5 text-sm font-semibold">
                  {CONDITIONS[p.condition]}
                </span>
              )}
              {p.stock_left !== null && p.available && (
                <span className="font-semibold text-brand-700">Only {p.stock_left} left</span>
              )}
            </p>

            <div className="mt-6">
              {shut && (
                <p className="mb-5 rounded-2xl bg-warning-50 px-4 py-3 text-warning-700">
                  <b>
                    {shop.away
                      ? 'This shop is taking a break.'
                      : `This shop is closed. ${opensAt(shop.opens_at)}.`}
                  </b>{' '}
                  You can put it in your cart now and order when it opens.
                </p>
              )}
              <BuyForm
                product={p.id}
                groups={p.options}
                priceKobo={p.price_kobo}
                bulk={p.bulk_prices}
                max={p.stock_left ?? 100}
                available={p.available}
                boost={boost}
              />
            </div>

            {p.bulk_prices.length > 0 && (
              <section
                aria-labelledby="bulk-h"
                className="mt-6 rounded-[1.25rem] bg-cuke-100 px-5 py-4"
              >
                <h2 id="bulk-h" className="font-sans text-base font-bold tracking-normal">
                  Buying more than one?
                </h2>
                <ul className="mt-1.5 space-y-1">
                  {p.bulk_prices.map((x) => (
                    <li key={x.min_qty} className="flex justify-between gap-4">
                      <span>{x.min_qty} or more</span>
                      <b className="nums">{formatNaira(x.unit_price_kobo)} each</b>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <ul className="mt-6 divide-y divide-line rounded-[1.25rem] border border-line px-5">
              <li className="flex gap-3.5 py-4">
                <Icon name="bike" size={24} className="mt-0.5 shrink-0 text-leaf-600" />
                <div className="min-w-0 flex-1">
                  {!area ? (
                    <p>
                      <b>What does delivery cost?</b>{' '}
                      <span className="text-muted">Tell us your area to see it here.</span>
                    </p>
                  ) : p.too_far ? (
                    <p>
                      <b>This shop does not deliver to {area.name}.</b>{' '}
                      <span className="text-muted">
                        You can collect it at the shop{shop.area ? ` in ${shop.area}` : ''}.
                      </span>
                    </p>
                  ) : (
                    <p>
                      <b>
                        {p.delivery_kobo === 0
                          ? `Free delivery to ${area.name}`
                          : `${formatNaira(p.delivery_kobo ?? 0)} to ${area.name}`}
                      </b>
                      <span className="block text-muted">
                        {p.distance_m !== null && `${distance(p.distance_m)} from the shop. `}
                        {p.free_over_kobo !== null &&
                          p.delivery_kobo !== 0 &&
                          `Free over ${formatNaira(p.free_over_kobo)}.`}
                      </span>
                    </p>
                  )}
                  <AreaPicker areas={areas} current={area} look="link" />
                </div>
              </li>
              <li className="flex gap-3.5 py-4">
                <Icon
                  name={page.door ? 'pen' : 'shield'}
                  size={24}
                  className="mt-0.5 shrink-0 text-leaf-600"
                />
                <p>
                  <b>
                    {page.door ? 'You can pay when it arrives' : 'Pay online, then sign for it'}
                  </b>
                  <span className="block text-muted">
                    {page.door
                      ? 'Check it, pay, then sign. Or pay online now.'
                      : 'If the shop cannot fill your order, your money goes back.'}
                  </span>
                </p>
              </li>
            </ul>

            <div className="mt-6 flex items-center gap-3.5">
              <ShopInitial name={shop.name} />
              <div className="min-w-0 flex-1">
                <p className="truncate font-bold">
                  <Link href={`/vendors/${shop.slug}`} className="hover:underline">
                    {shop.name}
                  </Link>
                </p>
                <p className="flex flex-wrap gap-x-2.5 text-sm">
                  <span className="text-muted">{shop.area ?? shop.category_name}</span>
                  <OpenState s={shop} />
                </p>
              </div>
              <FollowButton
                vendor={shop.id}
                shop={shop.name}
                following={follow?.following ?? false}
              />
            </div>

            {p.description && (
              <section aria-labelledby="about-h" className="mt-8">
                <h2 id="about-h" className="text-lg font-bold">
                  About this item
                </h2>
                <p className="mt-2 max-w-prose whitespace-pre-line leading-relaxed">
                  {p.description}
                </p>
              </section>
            )}
          </div>
        </div>
      </Wrap>

      <Wrap className="mt-12 space-y-12">
        {page.reviews.length > 0 && p.rating_tenths !== null && (
          <section id="reviews" aria-labelledby="rev-h" className="max-w-3xl scroll-mt-24">
            <SectionHead id="rev-h" title="What buyers say" />
            <ReviewSummary tenths={p.rating_tenths} count={p.rating_count} />
            <ReviewList items={page.reviews} />
          </section>
        )}
        {page.more.length > 0 && (
          <section aria-labelledby="more-h">
            <SectionHead
              id="more-h"
              title={`More from ${shop.name}`}
              href={`/vendors/${shop.slug}`}
              label="See the shop"
            />
            <ProductGrid items={page.more.slice(0, 5)} saved={saved} hideShop />
          </section>
        )}
        {page.similar.length > 0 && (
          <section aria-labelledby="sim-h">
            <SectionHead
              id="sim-h"
              title="You may also like"
              href={p.category ? `/products?category=${p.category}` : '/products'}
            />
            <ProductGrid items={page.similar.slice(0, 5)} saved={saved} />
          </section>
        )}
      </Wrap>
    </div>
  )
}
