import type { Metadata } from 'next'
import { ButtonLink } from '@/components/ui/button'
import { PageHeader } from '@/components/ui/card'
import { Icon } from '@/components/ui/icons'
import { Pager } from '@/components/ui/pager'
import { EmptyState } from '@/components/ui/states'
import { formatNaira } from '@/lib/money'
import { distance } from '@/lib/shop-text'
import { lagosDateTime, since } from '@/lib/time'
import { getDeliveryHistory, type HistoryRow } from '@/server/modules/riders/queries'

export const metadata: Metadata = { title: 'History' }

const PAGE = 20
const WHY: Record<string, string> = {
  shift_ended: 'You stopped work',
  rider_too_far: 'Too far',
  rider_vehicle_problem: 'Problem with your ride',
  rider_shop_not_ready: 'The shop was not ready',
}

function Row({ r }: { r: HistoryRow }) {
  const done = r.status === 'completed'
  return (
    <li className="flex items-start gap-3.5 border-line px-4 py-3.5 not-first:border-t sm:px-5">
      <span
        className={
          done
            ? 'mt-0.5 grid size-10 shrink-0 place-items-center rounded-full bg-cuke-100 text-leaf-700'
            : 'mt-0.5 grid size-10 shrink-0 place-items-center rounded-full bg-neutral-100 text-muted'
        }
      >
        <Icon name={done ? 'check' : 'return'} size={20} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-bold [overflow-wrap:anywhere]">
          {r.vendor_name}
          {r.deliver_to && ` to ${r.deliver_to}`}
        </span>
        <span className="block text-sm text-muted">
          {lagosDateTime(r.finished_at)},{' '}
          <span className="nums whitespace-nowrap">{r.order_number}</span>
        </span>
        <span className="block text-sm text-muted">
          {done
            ? [
                r.distance_m != null && distance(r.distance_m),
                `${since(r.accepted_at, new Date(r.finished_at).getTime())} from taking it to the signature`,
              ]
                .filter(Boolean)
                .join(', ')
            : `Given back. ${WHY[r.release_reason ?? ''] ?? ''}`}
        </span>
      </span>
      {r.earned_kobo != null && (
        <span className="display nums shrink-0 font-bold">{formatNaira(r.earned_kobo)}</span>
      )}
    </li>
  )
}

export default async function RiderHistory({
  searchParams,
}: {
  searchParams: Promise<{ page?: string }>
}) {
  const page = Math.max(1, Number.parseInt((await searchParams).page ?? '1', 10) || 1)
  const h = await getDeliveryHistory(PAGE + 1, (page - 1) * PAGE)
  const rows = h.rows.slice(0, PAGE)
  return (
    <>
      <PageHeader
        title="History"
        subtitle={
          h.completed > 0
            ? `${h.completed} ${h.completed === 1 ? 'delivery' : 'deliveries'} signed for${h.released > 0 ? `, ${h.released} given back` : ''}`
            : undefined
        }
      />
      {rows.length === 0 ? (
        <EmptyState
          icon="bike"
          title={page > 1 ? 'Nothing more here' : 'No delivery yet'}
          action={<ButtonLink href="/rider">See the deliveries</ButtonLink>}
        >
          Every delivery you finish stays on this page, with what it paid.
        </EmptyState>
      ) : (
        <ul className="overflow-hidden rounded-[1.35rem] border border-line bg-card">
          {rows.map((r) => (
            <Row key={r.assignment_id} r={r} />
          ))}
        </ul>
      )}
      <Pager basePath="/rider/history" page={page} hasMore={h.rows.length > PAGE} params={{}} />
    </>
  )
}
