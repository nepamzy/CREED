import type { Metadata } from 'next'
import { JoinShopForm } from '@/components/domain/join-shop-form'
import { ButtonLink } from '@/components/ui/button'
import { Card, PageHeader } from '@/components/ui/card'
import { EmptyState, ErrorState } from '@/components/ui/states'
import { showPhone } from '@/lib/phone'
import { getMyRider } from '@/server/modules/riders/queries'

export const metadata: Metadata = { title: 'Ride for a shop' }

export default async function JoinShop() {
  const me = await getMyRider()
  if (!me)
    return (
      <ErrorState title="We could not load your details">Reload the page in a moment.</ErrorState>
    )
  return (
    <div className="max-w-xl">
      <PageHeader
        breadcrumbs={[
          { label: 'My details', href: '/rider/profile' },
          { label: 'Ride for a shop' },
        ]}
        title="Ride for a shop"
      />
      {me.shop ? (
        <EmptyState
          icon="store"
          title={`You already ride for ${me.shop}`}
          action={<ButtonLink href="/rider">See the deliveries</ButtonLink>}
        >
          To change to another shop, ask them to take you off their list first.
        </EmptyState>
      ) : (
        <>
          <p className="mb-5 text-lg text-muted">
            {me.in_pool
              ? 'With a shop’s code you also get that shop’s own deliveries, and the shop pays you for those. Everything you get from Creed stays as it is.'
              : 'With a shop’s code you see its deliveries, and the shop pays you.'}
          </p>
          <Card>
            <JoinShopForm person={{ fullName: me.full_name, phone: showPhone(me.phone) }} />
          </Card>
        </>
      )}
    </div>
  )
}
