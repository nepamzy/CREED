import type { Metadata } from 'next'
import { FollowButton } from '@/components/shop/follow-button'
import { ProductGrid } from '@/components/shop/product-tile'
import { ShopTile } from '@/components/shop/shop-tile'
import { ButtonLink } from '@/components/ui/button'
import { PageHeader } from '@/components/ui/card'
import { EmptyState } from '@/components/ui/states'
import { currentArea } from '@/server/modules/location/areas'
import { followedShops, savedItems } from '@/server/modules/shop/queries'

export const metadata: Metadata = { title: 'Saved' }

export default async function SavedPage() {
  const area = (await currentArea())?.id ?? null
  const [items, shops] = await Promise.all([savedItems(area), followedShops(area)])
  return (
    <>
      <PageHeader
        title="Saved"
        breadcrumbs={[{ label: 'Account', href: '/account' }, { label: 'Saved' }]}
      />
      {items.length === 0 ? (
        <EmptyState
          title="Nothing saved yet"
          icon="heart"
          action={<ButtonLink href="/products">Look around</ButtonLink>}
        >
          Tap the heart on anything you like. We tell you when its price drops.
        </EmptyState>
      ) : (
        <ProductGrid items={items} saved={new Set(items.map((i) => i.id))} eager={4} />
      )}
      {shops.length > 0 && (
        <section aria-labelledby="follow-h" className="mt-12">
          <h2 id="follow-h" className="mb-4 text-2xl font-bold">
            Shops you follow
          </h2>
          <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {shops.map((s) => (
              <li key={s.id}>
                <ShopTile s={s} />
                <FollowButton
                  vendor={s.id}
                  shop={s.name}
                  following
                  className="mt-2 w-full justify-center"
                />
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  )
}
