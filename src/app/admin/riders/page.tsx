import type { Metadata } from 'next'
import Link from 'next/link'
import { Badge, type Tone } from '@/components/ui/badge'
import { ButtonLink } from '@/components/ui/button'
import { PageHeader } from '@/components/ui/card'
import { DataTable } from '@/components/ui/data-table'
import { LinkTabs, SearchBar } from '@/components/ui/list-controls'
import { EmptyState } from '@/components/ui/states'
import { formatNaira } from '@/lib/money'
import { showPhone } from '@/lib/phone'
import { VEHICLE_WORDS } from '@/lib/staff-words'
import { listRiders, type RiderRow } from '@/server/modules/admin/queries'
import { loadPrincipal } from '@/server/modules/identity-and-access/guard'

export const metadata: Metadata = { title: 'Riders' }

const GROUPS: { key: string; label: string; is: (r: RiderRow) => boolean }[] = [
  { key: 'all', label: 'All', is: () => true },
  { key: 'working', label: 'Working now', is: (r) => r.working },
  { key: 'creed', label: 'Ride for Creed', is: (r) => r.in_pool && r.status === 'approved' },
  { key: 'shop', label: 'Only for a shop', is: (r) => !r.in_pool && r.status === 'approved' },
  { key: 'stopped', label: 'Stopped', is: (r) => r.status === 'suspended' },
]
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
  searchParams: Promise<{ q?: string; show?: string }>
}) {
  const sp = await searchParams
  const [all, me] = await Promise.all([listRiders(), loadPrincipal()])
  const group = GROUPS.find((g) => g.key === sp.show) ?? GROUPS[0]!
  const q = (sp.q ?? '').trim().toLowerCase().slice(0, 60)
  const digits = q.replace(/\D/g, '').replace(/^0/, '')
  const rows = all.filter(
    (r) =>
      group.is(r) &&
      (!q ||
        r.name.toLowerCase().includes(q) ||
        (r.shop ?? '').toLowerCase().includes(q) ||
        (digits.length > 3 && (r.phone ?? '').replace(/\D/g, '').includes(digits))),
  )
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
        active={group.key}
        tabs={GROUPS.map((g) => ({
          key: g.key,
          label: g.label,
          count: all.filter(g.is).length,
          href: `/admin/riders${g.key === 'all' ? '' : `?show=${g.key}`}`,
        }))}
      />
      {all.length > 10 && (
        <SearchBar
          action="/admin/riders"
          q={q}
          label="Find a rider"
          placeholder="Name, shop or phone"
          hidden={{ show: group.key === 'all' ? undefined : group.key }}
        />
      )}
      <DataTable
        caption="Riders"
        rows={rows}
        rowKey={(r) => r.id}
        empty={
          <EmptyState title="No riders here" icon="bike">
            {all.length === 0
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
    </>
  )
}
