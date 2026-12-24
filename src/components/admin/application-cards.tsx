import Link from '@/components/ui/link'
import type { ReactNode } from 'react'
import { ActionButton } from '@/components/forms/action-button'
import { ConfirmAction } from '@/components/ui/confirm-action'
import { Badge } from '@/components/ui/badge'
import { showPhone } from '@/lib/phone'
import { VEHICLE_WORDS } from '@/lib/staff-words'
import { lagosDateTime } from '@/lib/time'
import { decideShopAction } from '@/server/modules/admin/actions'
import type { RiderApplicationRow, ShopApplication } from '@/server/modules/admin/queries'
import { decideRiderApplicationAction } from '@/server/modules/riders/admin-actions'
import { Facts } from './facts'

export const Phone = ({ n }: { n: string | null }) =>
  n ? (
    <a href={`tel:${n.replace(/[^0-9+]/g, '')}`} className="nums text-brand-700 hover:underline">
      {showPhone(n)}
    </a>
  ) : null

type Decided = {
  status: string
  decided_at: string | null
  decision_reason: string | null
  decided_by: string | null
}
const Outcome = ({ a }: { a: Decided }) => (
  <p className="text-sm text-muted">
    {a.status === 'approved' ? 'Approved' : 'Declined'}
    {a.decided_by ? ` by ${a.decided_by}` : ''}
    {a.decided_at ? ` on ${lagosDateTime(a.decided_at)}` : ''}
    {a.decision_reason ? `. ${a.decision_reason}` : ''}
  </p>
)

function Frame({
  name,
  at,
  children,
  foot,
}: {
  name: ReactNode
  at: string
  children: ReactNode
  foot: ReactNode
}) {
  return (
    <article className="flex flex-col rounded-[1.35rem] border border-line bg-card">
      <div className="flex-1 space-y-4 p-4 sm:p-5">
        <header>
          <h3 className="text-xl font-bold leading-tight [overflow-wrap:anywhere]">{name}</h3>
          <p className="text-sm text-muted">Asked on {lagosDateTime(at)}</p>
        </header>
        {children}
      </div>
      <footer className="border-t border-line p-4 sm:px-5">{foot}</footer>
    </article>
  )
}

export function ShopApplicationCard({ a }: { a: ShopApplication }) {
  const waiting = a.status === 'pending'
  return (
    <Frame
      name={
        a.vendor_id ? (
          <Link href={`/admin/vendors/${a.vendor_id}`} className="hover:underline">
            {a.name}
          </Link>
        ) : (
          a.name
        )
      }
      at={a.created_at}
      foot={
        waiting ? (
          <div className="flex flex-wrap gap-2">
            <ActionButton
              action={decideShopAction}
              fields={{ applicationId: a.id, decision: 'approve' }}
              label="Open this shop"
              pendingLabel="Opening…"
              variant="fresh"
            />
            <ConfirmAction
              action={decideShopAction}
              fields={{ applicationId: a.id, decision: 'reject' }}
              label="Decline"
              title={`Decline ${a.name}?`}
              description="The shop is not opened. They can ask again later."
              confirmLabel="Decline"
              danger
              variant="secondary"
              size="md"
              reasonLabel="Why? They get this by email."
            />
          </div>
        ) : (
          <Outcome a={a} />
        )
      }
    >
      {a.description && <p className="[overflow-wrap:anywhere]">{a.description}</p>}
      {(a.categories.length > 0 || a.other_category) && (
        <ul aria-label="What the shop sells" className="flex flex-wrap gap-1.5">
          {[...a.categories, ...(a.other_category ? [`Other: ${a.other_category}`] : [])].map(
            (c) => (
              <li key={c}>
                <Badge tone="neutral">{c}</Badge>
              </li>
            ),
          )}
        </ul>
      )}
      <Facts
        rows={[
          ['Owner', a.person],
          ['Phone', a.phone && <Phone key="p" n={a.phone} />],
          ['Email', a.email],
          ['Where', a.place],
          ['Area', a.area],
          [
            'Delivery',
            a.delivery_by === 'shop'
              ? 'The shop delivers itself'
              : a.delivery_by === 'creed'
                ? 'Creed’s riders'
                : null,
          ],
          ['Items added already', String(a.items)],
          ['Bank account', a.has_bank ? 'Added' : 'Not yet'],
        ]}
      />
    </Frame>
  )
}

export function RiderApplicationCard({ a }: { a: RiderApplicationRow }) {
  const waiting = a.status === 'pending'
  return (
    <Frame
      name={a.name}
      at={a.created_at}
      foot={
        waiting ? (
          <div className="flex flex-wrap gap-2">
            <ActionButton
              action={decideRiderApplicationAction}
              fields={{ applicationId: a.id, decision: 'approve' }}
              label="Let this rider start"
              pendingLabel="Saving…"
              variant="fresh"
            />
            <ConfirmAction
              action={decideRiderApplicationAction}
              fields={{ applicationId: a.id, decision: 'reject' }}
              label="Decline"
              title={`Decline ${a.name}?`}
              description="They cannot take deliveries. They can ask again later."
              confirmLabel="Decline"
              danger
              variant="secondary"
              size="md"
              reasonLabel="Why? They get this by email."
            />
          </div>
        ) : (
          <Outcome a={a} />
        )
      }
    >
      <Facts
        rows={[
          ['Phone', a.phone && <Phone key="p" n={a.phone} />],
          ['Email', a.email],
          ['Rides', a.vehicle_type && (VEHICLE_WORDS[a.vehicle_type] ?? a.vehicle_type)],
          ['Plate', a.plate],
          ['Lives in', a.area],
        ]}
      />
      {a.note && <p className="rounded-[1.1rem] bg-surface px-4 py-3">{a.note}</p>}
      {waiting && (
        <p className="text-sm text-muted">
          Call them first. Creed does not check an ID, so ask for one and for someone who knows
          them.
        </p>
      )}
    </Frame>
  )
}
