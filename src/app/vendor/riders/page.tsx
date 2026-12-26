import type { Metadata } from 'next'
import { Badge } from '@/components/ui/badge'
import { ButtonLink } from '@/components/ui/button'
import { Card, PageHeader } from '@/components/ui/card'
import { ConfirmAction } from '@/components/ui/confirm-action'
import { Icon } from '@/components/ui/icons'
import { Section } from '@/components/ui/section'
import { ErrorState } from '@/components/ui/states'
import { DeliveryMoney } from '@/components/vendor/delivery-money'
import { RiderCode } from '@/components/vendor/rider-code'
import { showPhone } from '@/lib/phone'
import { removeVendorRiderAction } from '@/server/modules/vendors-and-catalogue/shop-actions'
import {
  activeRiderCodes,
  deliveryRider,
  getMyVendor,
  listRiderTeam,
  type RiderTeamMember,
} from '@/server/modules/vendors-and-catalogue/vendor-queries'

export const metadata: Metadata = { title: 'My riders' }

const seen = (s: number) =>
  s < 90
    ? 'just now'
    : s < 5400
      ? `${Math.round(s / 60)} minutes ago`
      : `${Math.round(s / 3600)} hours ago`

function Rider({ r, owner }: { r: RiderTeamMember; owner: boolean }) {
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-3 border-line px-4 py-4 not-first:border-t sm:px-5">
      <span className="min-w-0 flex-1 basis-52">
        <span className="flex flex-wrap items-center gap-2 font-bold">
          {r.name}
          {r.on_shift ? <Badge tone="success">Working now</Badge> : <Badge>Not working</Badge>}
        </span>
        <span className="block text-sm text-muted">
          {r.on_shift && r.lat !== null && r.lng !== null && r.age_seconds !== null ? (
            <>
              Seen {seen(r.age_seconds)}.{' '}
              <a
                className="font-semibold text-brand-700 underline"
                href={`https://www.google.com/maps?q=${r.lat},${r.lng}`}
                target="_blank"
                rel="noopener noreferrer"
              >
                Show on the map
              </a>
            </>
          ) : r.on_shift ? (
            'Has not shared a place yet'
          ) : (
            'You see where a rider is while they work'
          )}
        </span>
      </span>
      {r.phone && (
        <ButtonLink
          href={`tel:${r.phone.replace(/[^0-9+]/g, '')}`}
          variant="secondary"
          size="sm"
          aria-label={`Call ${r.name}, ${showPhone(r.phone)}`}
        >
          <Icon name="phone" size={18} /> Call
        </ButtonLink>
      )}
      {owner && (
        <ConfirmAction
          action={removeVendorRiderAction}
          fields={{ riderId: r.id }}
          label="Remove"
          title={`Remove ${r.name}?`}
          description="They can no longer take your orders. A delivery they already have stays with them until it is finished."
          confirmLabel="Remove them"
          danger
          variant="ghost"
        />
      )}
    </li>
  )
}

export default async function MyRiders() {
  const vendor = await getMyVendor()
  if (!vendor) return <ErrorState title="We could not load your shop" />
  const owner = vendor.staff_role === 'owner'
  const [team, codes, paid] = await Promise.all([
    listRiderTeam(vendor.id),
    owner ? activeRiderCodes(vendor.id) : Promise.resolve([]),
    deliveryRider(vendor.id),
  ])
  return (
    <>
      <PageHeader
        title="My riders"
        subtitle="Your rider takes your orders to customers. With no rider, take them yourself."
      />
      <Section title="Your team" id="team">
        {team.length > 0 ? (
          <ul className="max-w-3xl overflow-hidden rounded-[1.35rem] border border-line bg-card">
            {team.map((r) => (
              <Rider key={r.id} r={r} owner={owner} />
            ))}
          </ul>
        ) : (
          <p className="max-w-3xl rounded-[1.35rem] border border-line bg-card px-5 py-5 text-muted">
            No riders yet. You can still sell: tap “I am delivering it” on an order.
          </p>
        )}
      </Section>
      {owner && team.length > 0 && paid && (
        <Section title="Delivery money" id="money">
          <Card className="max-w-3xl">
            <DeliveryMoney team={team} paid={paid} />
          </Card>
        </Section>
      )}
      {owner && (
        <Section title="Add a rider" id="add">
          <Card className="max-w-3xl">
            <ol className="mb-5 list-decimal space-y-1.5 pl-5">
              <li>Make a code and give it to your rider.</li>
              <li>
                The rider opens Creed, taps “Deliver with Creed” and types the code while signing
                up.
              </li>
              <li>They appear in your team and get the orders of your shop.</li>
              <li>They add their bank account under My pay.</li>
            </ol>
            <RiderCode active={codes} />
          </Card>
        </Section>
      )}
    </>
  )
}
