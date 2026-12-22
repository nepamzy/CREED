import type { Metadata } from 'next'
import Link from 'next/link'
import { AreaPicker } from '@/components/shop/area-picker'
import { CategoryTile } from '@/components/shop/category-tile'
import { Hero, Promise as CreedPromise } from '@/components/shop/hero'
import { JsonLd } from '@/components/shop/json-ld'
import { ProductGrid, ProductRow } from '@/components/shop/product-tile'
import { SectionHead } from '@/components/shop/section-head'
import { ShopTile } from '@/components/shop/shop-tile'
import { Wrap } from '@/components/shells/store-shell'
import { ButtonLink } from '@/components/ui/button'
import { Icon } from '@/components/ui/icons'
import { EmptyState, ErrorState } from '@/components/ui/states'
import { siteUrl } from '@/lib/site'
import { currentArea } from '@/server/modules/location/areas'
import { buyAgain, facts, homeFeed, listAreas, savedIds } from '@/server/modules/shop/queries'
import type { Category } from '@/server/modules/shop/types'

export const metadata: Metadata = {
  title: { absolute: 'Creed: buy from shops across Kaduna, delivered to your door' },
  description:
    'Rice, shoes, phones, furniture, food and more from shops across Kaduna. See the full price with delivery first, then sign when it arrives.',
  alternates: { canonical: '/' },
}

/** Categories that have something to sell come first; the rest fill the row while Creed is new. */
const firstCategories = (all: Category[], n: number) =>
  [...all].sort((a, b) => Number(b.products > 0) - Number(a.products > 0)).slice(0, n)

export default async function HomePage() {
  const area = await currentArea()
  const [feed, saved, again, areas, f] = await Promise.all([
    homeFeed(area?.id ?? null),
    savedIds(),
    buyAgain(area?.id ?? null),
    listAreas(),
    facts(),
  ])
  const url = siteUrl()
  const nothing = feed && feed.popular.length + feed.deals.length + feed.fresh.length === 0
  return (
    <>
      <JsonLd
        data={{
          '@context': 'https://schema.org',
          '@graph': [
            {
              '@type': 'Organization',
              '@id': `${url}/#creed`,
              name: 'Creed',
              url,
              logo: `${url}/icons/icon-512.png`,
              areaServed: { '@type': 'State', name: 'Kaduna State, Nigeria' },
            },
            {
              '@type': 'WebSite',
              name: 'Creed',
              url,
              publisher: { '@id': `${url}/#creed` },
              potentialAction: {
                '@type': 'SearchAction',
                target: `${url}/products?q={search_term_string}`,
                'query-input': 'required name=search_term_string',
              },
            },
          ],
        }}
      />
      <Hero />
      {!feed ? (
        <Wrap className="py-12">
          <ErrorState title="We could not load the shops">
            Check your connection and try again.
          </ErrorState>
        </Wrap>
      ) : (
        <Wrap className="space-y-12 pt-6 md:pt-14 lg:space-y-16">
          <section aria-labelledby="cat-h">
            <h2 id="cat-h" className="sr-only">
              Shop by category
            </h2>
            <ul className="grid grid-cols-4 gap-x-3 gap-y-5 sm:grid-cols-6 lg:grid-cols-9">
              {firstCategories(feed.categories, 17).map((c, i) => (
                <li
                  key={c.slug}
                  className={
                    i < 7
                      ? ''
                      : i < 11
                        ? 'hidden sm:block'
                        : 'hidden lg:block'
                  }
                >
                  <CategoryTile slug={c.slug} name={c.name} photo={c.photo} eager={i < 8} />
                </li>
              ))}
              <li>
                <Link href="/categories" className="flex flex-col items-center gap-2 text-center">
                  <span className="grid aspect-square w-full max-w-28 place-items-center rounded-[1.4rem] bg-cuke-400">
                    <Icon name="grid" size={30} />
                  </span>
                  <span className="text-[0.84rem] font-bold leading-tight">All categories</span>
                </Link>
              </li>
            </ul>
          </section>

          {!area && areas.length > 0 && (
            <section
              aria-labelledby="area-h"
              className="flex flex-wrap items-center gap-x-6 gap-y-4 rounded-[1.4rem] bg-cuke-100 px-5 py-5 sm:px-7"
            >
              <div className="min-w-0 flex-1 basis-60">
                <h2 id="area-h" className="text-lg font-bold leading-snug">
                  Where are you in Kaduna?
                </h2>
                <p className="mt-1">Choose your area to see what delivery costs on every item.</p>
              </div>
              <AreaPicker areas={areas} current={null} look="button" />
            </section>
          )}

          {nothing && (
            <EmptyState
              title="The first shops are setting up"
              icon="store"
              action={<ButtonLink href="/sell">Open your shop</ButtonLink>}
            >
              Nothing is on sale yet. Do you sell in Kaduna? Open your shop now and be the first
              one people see here.
            </EmptyState>
          )}

          {feed.deals.length > 0 && (
            <section aria-labelledby="deals-h">
              <SectionHead id="deals-h" title="Deals ending soon" href="/deals" />
              <ProductRow items={feed.deals} saved={saved} />
            </section>
          )}

          {again.length > 0 && (
            <section aria-labelledby="again-h">
              <SectionHead id="again-h" title="Buy again" href="/orders" label="My orders" />
              <ProductRow items={again} saved={saved} />
            </section>
          )}

          {feed.popular.length > 0 && (
            <section aria-labelledby="pop-h">
              <SectionHead
                id="pop-h"
                title={area ? `Popular in ${area.name}` : 'Popular in Kaduna'}
                href="/products?sort=popular"
              />
              <ProductGrid items={feed.popular.slice(0, 10)} saved={saved} eager={2} />
            </section>
          )}

          <CreedPromise />

          {feed.shops.length > 0 && (
            <section aria-labelledby="shops-h">
              <SectionHead
                id="shops-h"
                title={area ? 'Shops near you' : 'Shops on Creed'}
                href="/vendors"
              />
              <ul className="slide-row -mx-4 auto-cols-[78%] gap-3 px-4 pb-1 sm:auto-cols-[44%] sm:gap-4 lg:auto-cols-[31.8%]">
                {feed.shops.map((s) => (
                  <li key={s.id} className="min-w-0">
                    <ShopTile s={s} />
                  </li>
                ))}
              </ul>
            </section>
          )}

          {feed.fresh.length > 0 && (
            <section aria-labelledby="new-h">
              <SectionHead id="new-h" title="Just added" href="/products?sort=newest" />
              <ProductGrid items={feed.fresh.slice(0, 10)} saved={saved} />
            </section>
          )}

          <section aria-labelledby="work-h" className="grid gap-4 md:grid-cols-2">
            <h2 id="work-h" className="sr-only">
              Work with Creed
            </h2>
            <div className="flex flex-col items-start rounded-[1.75rem] bg-brand-50 p-6 sm:p-8">
              <h3 className="display text-xl leading-snug sm:text-2xl">
                You sell in Kaduna? Put your shop here.
              </h3>
              <p className="mb-5 mt-2 text-muted">
                Opening a shop is free. You pay {f ? `${f.commission_bps / 100}%` : 'a small share'}{' '}
                only when something sells, and a Creed rider can carry it for you.
              </p>
              <ButtonLink href="/sell" className="mt-auto">
                Open my shop
              </ButtonLink>
            </div>
            <div className="flex flex-col items-start rounded-[1.75rem] bg-leaf-50 p-6 sm:p-8">
              <h3 className="display text-xl leading-snug sm:text-2xl">
                You have a bike, a keke or a car? Deliver with us.
              </h3>
              <p className="mb-5 mt-2 text-muted">
                Choose your own hours. You see what each delivery pays before you accept it.
              </p>
              <ButtonLink href="/ride" className="mt-auto bg-leaf-600 hover:bg-leaf-700">
                Become a rider
              </ButtonLink>
            </div>
          </section>
        </Wrap>
      )}
    </>
  )
}
