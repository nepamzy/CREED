import type { Metadata } from 'next'
import { RiderDetailsForm } from '@/components/rider/details-form'
import { LinkList } from '@/components/shop/link-list'
import { Card, PageHeader } from '@/components/ui/card'
import { ErrorState } from '@/components/ui/states'
import { showPhone } from '@/lib/phone'
import { listAreas } from '@/server/modules/shop/queries'
import { getMyRider } from '@/server/modules/riders/queries'

export const metadata: Metadata = { title: 'My details' }

export default async function RiderProfile() {
  const [me, areas] = await Promise.all([getMyRider(), listAreas()])
  if (!me)
    return (
      <ErrorState title="We could not load your details">Reload the page in a moment.</ErrorState>
    )
  return (
    <div className="max-w-2xl">
      <PageHeader title="My details" subtitle={me.full_name} />
      <Card className="mb-8">
        <RiderDetailsForm
          areas={areas}
          phone={showPhone(me.phone)}
          start={{ vehicle: me.vehicle_type, plate: me.plate, areaId: me.area_id }}
        />
      </Card>
      <LinkList
        title="More"
        rows={[
          me.shop
            ? {
                href: '/rider/history',
                icon: 'store',
                title: `You ride for ${me.shop}`,
                text: 'You see their deliveries, and they pay you.',
              }
            : {
                href: '/rider/join-shop',
                icon: 'store',
                title: 'Ride for one shop',
                text: 'A shop that wants its own rider gives you a code.',
              },
          {
            href: '/account/profile',
            icon: 'user',
            title: 'Your name and e-mail',
            text: 'What you gave us when you signed up.',
          },
        ]}
      />
      {me.terms_approved && (
        <details className="mt-8 rounded-[1.35rem] border border-line bg-card px-5 py-3">
          <summary className="touch-target flex cursor-pointer items-center font-bold">
            {me.terms_title}
          </summary>
          <p className="whitespace-pre-line pb-3 pt-2">{me.terms_body}</p>
        </details>
      )}
    </div>
  )
}
