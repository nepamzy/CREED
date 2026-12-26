import type { Metadata } from 'next'
import Link from '@/components/ui/link'
import { Badge, type Tone } from '@/components/ui/badge'
import { ButtonLink } from '@/components/ui/button'
import { PageHeader } from '@/components/ui/card'
import { DataTable } from '@/components/ui/data-table'
import { LinkTabs, SearchBar } from '@/components/ui/list-controls'
import { Pager } from '@/components/ui/pager'
import { EmptyState, ErrorState } from '@/components/ui/states'
import { formatNaira } from '@/lib/money'
import { showPhone } from '@/lib/phone'
import { VEHICLE_WORDS } from '@/lib/staff-words'
import {
  listRiders,
  RIDER_GROUPS,
  type RiderGroup,
  type RiderRow,
} from '@/server/modules/admin/queries'
import { pageParam } from '@/server/modules/engagement/queries'
import { loadPrincipal } from '@/server/modules/identity-and-access/guard'

export const metadata: Metadata = { title: 'Riders' }

const LABELS: Record<RiderGroup, string> = {
  all: 'All',
  working: 'Working now',
  creed: 'Ride for Creed',
  shop: 'Only for a shop',
  stopped: 'Stopped',
}
const state = (r: RiderRow): { tone: Tone; text: string } =>
  r.status === 'suspended'
    ? { tone: 'danger', text: 'Stopped' }
    : r.carrying > 0
      ? { tone: 'info', text: r.carrying === 1 ? 'Has a delivery' : `Has ${r.carrying} deliveries` }
      : r.working
        ? { tone: 'success', text: 'Working' }
        : { tone: 'neutral', text: 'Off' }

export default async function Riders({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; show?: string; page?: string }>
}) {
  const sp = await searchParams
  const show = RIDER_GROUPS.find((g) => g === sp.show) ?? 'all'
  const q = (sp.q ?? '').trim().slice(0, 60)
  const page = pageParam(sp.page)
  const [data, me] = await Promise.all([listRiders(show, q, page), loadPrincipal()])
  if (!data) return <ErrorState>The riders could not be read.</ErrorState>
  return (
    <>
      <PageHeader
        title="Riders"
        subtitle="Who brings the orders."
        actions={
          me.roles.includes('platform_admin') && (
            <ButtonLink href="/admin/applications#riders" variant="secondary">
              Riders who want to start
            </ButtonLink>
          )
        }
      />
      <LinkTabs
        label="Riders"
        active={show}
        tabs={RIDER_GROUPS.map((g) => ({
          key: g,
          label: LABELS[g],
          count: data.counts[g],
          href: `/admin/riders${g === 'all' ? '' : `?show=${g}`}`,
        }))}
      />
      {(data.counts.all > 10 || q) && (
        <SearchBar
          action="/admin/riders"
          q={q}
          label="Find a rider"
          placeholder="Name, shop or phone"
          hidden={{ show: show === 'all' ? undefined : show }}
        />
      )}
      <DataTable
        caption="Riders"
        rows={data.rows}
        rowKey={(r) => r.id}
        empty={
          <EmptyState title="No riders here" icon="bike">
            {data.counts.all === 0
              ? 'Riders sign up on the “Ride” page. You find them under Applications.'
              : undefined}
          </EmptyState>
        }
        columns={[
          {
            header: 'Rider',
            cell: (r) => (
              <>
                <Link
                  href={`/admin/riders/${r.id}`}
                  className="font-bold text-brand-700 hover:underline"
                >
                  {r.name}
                </Link>
                <span className="block text-sm text-muted">
                  {[r.vehicle_type && (VEHICLE_WORDS[r.vehicle_type] ?? r.vehicle_type), r.plate]
                    .filter(Boolean)
                    .join(', ')}
                </span>
              </>
            ),
          },
          {
            header: 'Now',
            cell: (r) => {
              const w = state(r)
              return <Badge tone={w.tone}>{w.text}</Badge>
            },
          },
          {
            header: 'Phone',
            cell: (r) =>
              r.phone ? (
                <a
                  href={`tel:${r.phone.replace(/[^0-9+]/g, '')}`}
                  className="nums whitespace-nowrap hover:underline"
                >
                  {showPhone(r.phone)}
                </a>
              ) : (
                ''
              ),
          },
          {
            header: 'Rides for',
            cell: (r) => (r.in_pool ? (r.shop ? `Creed and ${r.shop}` : 'Creed') : (r.shop ?? '')),
          },
          { header: 'Deliveries', align: 'right', cell: (r) => r.deliveries },
          {
            header: 'To pay',
            align: 'right',
            cell: (r) => (r.balance_kobo === null ? '' : formatNaira(r.balance_kobo)),
          },
        ]}
      />
      <Pager
        basePath="/admin/riders"
        page={page}
        hasMore={data.more}
        params={{ q, show: show === 'all' ? undefined : show }}
      />
    </>
  )
}
