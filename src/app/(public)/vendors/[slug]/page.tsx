import type { Metadata } from 'next'
import Link from '@/components/ui/link'
import { notFound } from 'next/navigation'
import { ReportReviewForm } from '@/components/domain/engagement-forms'
import { AreaPicker } from '@/components/shop/area-picker'
import { FollowButton } from '@/components/shop/follow-button'
import { JsonLd } from '@/components/shop/json-ld'
import { ProductGrid } from '@/components/shop/product-tile'
import { ReviewList, ReviewSummary } from '@/components/shop/reviews'
import { SectionHead } from '@/components/shop/section-head'
import { ShareButton } from '@/components/shop/share-button'
import { OpenState, Rating, ShopInitial } from '@/components/shop/shop-tile'
import { Wrap } from '@/components/shells/store-shell'
import { Breadcrumbs } from '@/components/ui/breadcrumbs'
import { Icon } from '@/components/ui/icons'
import { Pager } from '@/components/ui/pager'
import { EmptyState } from '@/components/ui/states'
import { formatNaira } from '@/lib/money'
import { distance, opensAt, stars } from '@/lib/shop-text'
import { siteUrl } from '@/lib/site'
import { pageParam } from '@/server/modules/engagement/queries'
import { loadPrincipal } from '@/server/modules/identity-and-access/guard'
import { currentArea } from '@/server/modules/location/areas'
import { follows, getShop, listAreas, savedIds, shopReviews } from '@/server/modules/shop/queries'
import type { ProductCard, ShopPage } from '@/server/modules/shop/types'
import { hoursByDay, WEEKDAYS } from '@/server/modules/vendors-and-catalogue/hours'

type Props = { params: Promise<{ slug: string }>; searchParams: Promise<{ rpage?: string }> }

const bannerUrl = (s: { slug: string; banner: number | null }, extra = '') =>
  `/api/vendors/${s.slug}/banner?v=${s.banner}${extra}`

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const page = await getShop((await params).slug, (await currentArea())?.id ?? null)
  if (!page) return { title: 'Shop not found', robots: { index: false } }
  const { shop } = page
  const description =
    shop.description?.slice(0, 160) ??
    `${shop.name}${shop.area ? ` in ${shop.area}` : ''}, Kaduna. ${shop.products} items on Creed.`
  // a shared link shows the shop's own banner when it has one
  const image = shop.banner
    ? { url: bannerUrl(shop, '&w=1400&f=jpg'), alt: shop.name }
    : { url: '/brand/share.jpg', width: 1200, height: 630, alt: 'Creed' }
  return {
    title: `${shop.name}${shop.area ? `, ${shop.area}` : ''}`,
    description,
    alternates: { canonical: `/vendors/${shop.slug}` },
    openGraph: {
      type: 'website',
      siteName: 'Creed',
      title: shop.name,
      description,
      images: [image],
    },
    twitter: { card: 'summary_large_image', title: shop.name, description, images: [image.url] },
  }
}

const DAY = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
function facts({ shop, hours }: ShopPage) {
  const url = siteUrl()
  return {
    '@context': 'https://schema.org',
    '@type': shop.food ? 'Restaurant' : 'Store',
    name: shop.name,
    url: `${url}/vendors/${shop.slug}`,
    description: shop.description ?? undefined,
    image: shop.banner ? `${url}${bannerUrl(shop, '&w=1400&f=jpg')}` : undefined,
    address: {
      '@type': 'PostalAddress',
      streetAddress: shop.address ?? undefined,
      addressLocality: shop.area ?? 'Kaduna',
      addressRegion: 'Kaduna',
      addressCountry: 'NG',
    },
    openingHoursSpecification: hours.map((h) => ({
      '@type': 'OpeningHoursSpecification',
      dayOfWeek: DAY[h.weekday],
      opens: h.opens,
      closes: h.closes,
    })),
    aggregateRating:
      shop.rating_tenths && shop.rating_count > 0
        ? {
            '@type': 'AggregateRating',
            ratingValue: stars(shop.rating_tenths),
            reviewCount: shop.rating_count,
          }
        : undefined,
  }
}

/** The shop's items under its own headings, in the order the shop put them. */
function sections(products: ProductCard[]) {
  const out = new Map<string, ProductCard[]>()
  for (const p of products) out.set(p.section ?? '', [...(out.get(p.section ?? '') ?? []), p])
  return [...out].map(([name, items], i) => ({
    name: name || (out.size > 1 ? 'More items' : 'Items'),
    items,
    id: `part-${i + 1}`,
  }))
}

export default async function ShopPageView({ params, searchParams }: Props) {
  const { slug } = await params
  const rpage = pageParam((await searchParams).rpage)
  const [area, areas] = await Promise.all([currentArea(), listAreas()])
  const page = await getShop(slug, area?.id ?? null)
  if (!page) notFound()
  const { shop, products, hours } = page
  const [saved, follow, reviews, who] = await Promise.all([
    savedIds(),
    follows(shop.id),
    shopReviews(slug, rpage),
    loadPrincipal(),
  ])
  const parts = sections(products)
  const deals = products.filter((p) => p.regular_kobo !== null)
  const byDay = hoursByDay(hours)
  const url = `${siteUrl()}/vendors/${shop.slug}`
  return (
    <>
      <JsonLd data={facts(page)} />
      <Wrap className="lg:pt-6">
        <div className="hidden lg:block">
          <Breadcrumbs
            items={[
              { label: 'Home', href: '/' },
              { label: 'Shops', href: '/vendors' },
              { label: shop.name },
            ]}
          />
        </div>
        {shop.banner && (
          // eslint-disable-next-line @next/next/no-img-element -- the banner route already makes the right size and format
          <img
            src={bannerUrl(shop, '&w=900')}
            srcSet={`${bannerUrl(shop, '&w=600')} 600w, ${bannerUrl(shop, '&w=900')} 900w, ${bannerUrl(shop, '&w=1400')} 1400w`}
            sizes="(min-width: 1152px) 1120px, 100vw"
            alt=""
            className="-mx-4 w-[calc(100%+2rem)] max-w-none sm:mx-0 sm:w-full sm:rounded-[1.75rem]"
          />
        )}
        <div className="flex flex-wrap items-start gap-x-5 gap-y-4 pt-5">
          <ShopInitial name={shop.name} size="lg" />
          <div className="min-w-0 flex-1 basis-64">
            <h1 className="text-2xl font-bold leading-tight sm:text-3xl">{shop.name}</h1>
            <p className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1">
              <OpenState s={shop} />
              <Rating tenths={shop.rating_tenths} count={shop.rating_count} />
              {shop.area && (
                <span className="inline-flex items-center gap-1 text-muted">
                  <Icon name="pin" size={17} /> {shop.area}
                </span>
              )}
              {shop.orders_done >= 5 && (
                <span className="text-muted">{shop.orders_done} orders delivered</span>
              )}
            </p>
            {shop.description && (
              <p className="mt-3 max-w-prose whitespace-pre-line">{shop.description}</p>
            )}
          </div>
          <div className="flex gap-2">
            <FollowButton vendor={shop.id} shop={shop.name} following={follow} />
            <ShareButton url={url} title={shop.name} text={`${shop.name} on Creed`} look="plain" />
          </div>
        </div>

        <ul className="mt-5 flex flex-wrap gap-x-8 gap-y-3 rounded-[1.25rem] bg-surface px-5 py-4">
          <li className="flex items-center gap-2.5">
            <Icon name="bike" size={22} className="shrink-0 text-leaf-600" />
            <div>
              {!area
                ? 'Choose your area to see the delivery price. '
                : shop.too_far
                  ? `Does not deliver to ${area.name}. You can collect at the shop. `
                  : shop.delivery_kobo === 0
                    ? `Free delivery to ${area.name}. `
                    : `${formatNaira(shop.delivery_kobo ?? 0)} to ${area.name}${shop.distance_m !== null ? `, ${distance(shop.distance_m)} away` : ''}. `}
              <AreaPicker areas={areas} current={area} look="link" className="min-h-0" />
            </div>
          </li>
          {shop.free_over_kobo !== null && (
            <li className="flex items-center gap-2.5">
              <Icon name="tag" size={22} className="shrink-0 text-leaf-600" />
              Free delivery over {formatNaira(shop.free_over_kobo)}
            </li>
          )}
          <li className="flex items-center gap-2.5">
            <Icon name="clock" size={22} className="shrink-0 text-leaf-600" />
            Ready in about {shop.prep_minutes} minutes
          </li>
          {shop.door && (
            <li className="flex items-center gap-2.5">
              <Icon name="pen" size={22} className="shrink-0 text-leaf-600" />
              {page.payFirst === null
                ? 'You can pay when it arrives'
                : page.payFirst === 100
                  ? 'Paid before delivery'
                  : `${page.payFirst}% is paid before delivery`}
            </li>
          )}
        </ul>

        {(shop.away || (shop.food && !shop.open_now)) && (
          <p className="mt-5 rounded-2xl bg-warning-50 px-4 py-3 text-warning-700">
            <b>
              {shop.away
                ? 'This shop is taking a break.'
                : `Closed right now. ${opensAt(shop.opens_at)}.`}
            </b>{' '}
            You can fill your cart now and order when it opens.
          </p>
        )}

        {parts.length > 2 && (
          <nav
            aria-label="Parts of this shop"
            className="slide-row sticky top-15 z-10 -mx-4 mt-6 auto-cols-max gap-2 bg-card px-4 py-2 lg:top-29"
          >
            {parts.map((s) => (
              <a
                key={s.id}
                href={`#${s.id}`}
                className="touch-target inline-flex items-center whitespace-nowrap rounded-full bg-surface px-4 font-semibold hover:bg-neutral-100"
              >
                {s.name}
              </a>
            ))}
          </nav>
        )}

        <div className="mt-8 space-y-12">
          {products.length === 0 && (
            <EmptyState title="No items yet" icon="package">
              This shop is still adding its items. Follow it and we tell you when they are here.
            </EmptyState>
          )}
          {deals.length > 0 && deals.length < products.length && (
            <section aria-labelledby="deals-h">
              <SectionHead id="deals-h" title="Deals in this shop" />
              <ProductGrid items={deals.slice(0, 5)} saved={saved} hideShop eager={2} />
            </section>
          )}
          {parts.map((s, i) => (
            <section key={s.id} id={s.id} aria-labelledby={`${s.id}-h`} className="scroll-mt-32">
              <SectionHead id={`${s.id}-h`} title={s.name} />
              <ProductGrid items={s.items} saved={saved} hideShop eager={i === 0 ? 4 : 0} />
            </section>
          ))}

          <div className="grid grid-cols-1 gap-12 md:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
            <section id="reviews" aria-labelledby="rev-h" className="scroll-mt-24">
              <SectionHead id="rev-h" title="What buyers say" />
              {!reviews || reviews.count === 0 ? (
                <p className="text-muted">
                  No reviews yet. Only people who bought here can write one.
                </p>
              ) : (
                <>
                  <ReviewSummary tenths={reviews.average_tenths ?? 0} count={reviews.count} />
                  <ReviewList items={reviews.reviews}>
                    {who.authenticated ? (id) => <ReportReviewForm reviewId={id} /> : undefined}
                  </ReviewList>
                  <Pager
                    basePath={`/vendors/${slug}`}
                    page={rpage}
                    pageKey="rpage"
                    hasMore={rpage * 10 < reviews.count}
                  />
                </>
              )}
            </section>
            <section aria-labelledby="hours-h">
              <SectionHead id="hours-h" title="Opening hours" />
              {hours.length === 0 ? (
                <p className="text-muted">This shop has not set its hours yet.</p>
              ) : (
                <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2">
                  {WEEKDAYS.map((d, i) => (
                    <div key={d} className="contents">
                      <dt className="text-muted">{d}</dt>
                      <dd className="nums font-medium">
                        {byDay[i]?.map((r) => `${r.from} to ${r.to}`).join(', ') ?? 'Closed'}
                      </dd>
                    </div>
                  ))}
                </dl>
              )}
              {shop.address && (
                <p className="mt-5 flex gap-2">
                  <Icon name="pin" size={20} className="mt-0.5 shrink-0 text-muted" />
                  <span>
                    {shop.address}
                    {shop.area && `, ${shop.area}`}
                  </span>
                </p>
              )}
            </section>
          </div>
          <p>
            <Link href="/contact" className="font-semibold text-brand-700 underline">
              Something wrong with this shop? Tell us
            </Link>
          </p>
        </div>
      </Wrap>
    </>
  )
}
