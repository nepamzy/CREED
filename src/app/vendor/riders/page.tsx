import type { Metadata } from 'next'
import { Badge } from '@/components/ui/badge'
import { ButtonLink } from '@/components/ui/button'
import { Card, PageHeader } from '@/components/ui/card'
import { ConfirmAction } from '@/components/ui/confirm-action'
import { Icon } from '@/components/ui/icons'
import { Section } from '@/components/ui/section'
import { ErrorState } from '@/components/ui/states'
import { RiderCode } from '@/components/vendor/rider-code'
import { showPhone } from '@/lib/phone'
import { removeVendorRiderAction } from '@/server/modules/vendors-and-catalogue/shop-actions'
import { shopSettings } from '@/server/modules/vendors-and-catalogue/shop-desk'
import {
  activeRiderCodes,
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
  const [team, codes, { shop }] = await Promise.all([
    listRiderTeam(vendor.id),
    owner ? activeRiderCodes(vendor.id) : Promise.resolve([]),
    shopSettings(vendor.id),
  ])
  const own = shop?.delivery_by === 'shop'
  return (
    <>
      <PageHeader title="My riders" />
      {!own && (
        <Card className="mb-8 max-w-3xl">
          <h2 className="text-lg font-bold">Creed riders deliver for you</h2>
          <p className="mb-4 mt-1 text-muted">
            When an order is ready, every rider who is working gets a message. The first one who
            takes it comes to your shop. You do not need riders of your own. If you have some and
            want to use them, change who delivers.
          </p>
          <ButtonLink href="/vendor/profile#delivery" variant="secondary">
            Change who delivers
          </ButtonLink>
        </Card>
      )}
      {(own || team.length > 0) && (
        <Section title="Your team" id="team">
          {team.length > 0 ? (
            <ul className="max-w-3xl overflow-hidden rounded-[1.35rem] border border-line bg-card">
              {team.map((r) => (
                <Rider key={r.id} r={r} owner={owner} />
              ))}
            </ul>
          ) : (
            <p className="max-w-3xl rounded-[1.35rem] border border-line bg-card px-5 py-5 text-muted">
              No riders yet. Until one joins, customers can only collect their orders.
            </p>
          )}
        </Section>
      )}
      {own && owner && (
        <Section title="Add a rider" id="add">
          <Card className="max-w-3xl">
            <ol className="mb-5 list-decimal space-y-1.5 pl-5">
              <li>Make a code and give it to your rider.</li>
              <li>
                The rider opens Creed, taps “Deliver with Creed” and types the code while signing
                up.
              </li>
              <li>They appear in your team, and only get orders from your shop.</li>
            </ol>
            <RiderCode active={codes} />
          </Card>
        </Section>
      )}
    </>
  )
}
