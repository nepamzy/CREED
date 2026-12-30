import type { Metadata } from 'next'
import Link from '@/components/ui/link'
import { ActionForm } from '@/components/forms/action-form'
import { Badge, type Tone } from '@/components/ui/badge'
import { ButtonLink } from '@/components/ui/button'
import { PageHeader } from '@/components/ui/card'
import { DataTable } from '@/components/ui/data-table'
import { LinkTabs, SearchBar } from '@/components/ui/list-controls'
import { Pager } from '@/components/ui/pager'
import { EmptyState, ErrorState } from '@/components/ui/states'
import { formatNaira } from '@/lib/money'
import { featureShopAction } from '@/server/modules/admin/actions'
import {
  ADMIN_PAGE_SIZE,
  featuredShops,
  listShops,
  type ShopRow,
} from '@/server/modules/admin/queries'
import { pageParam } from '@/server/modules/engagement/queries'
import { loadPrincipal } from '@/server/modules/identity-and-access/guard'

export const metadata: Metadata = { title: 'Shops' }

const TABS = [
  ['all', 'All'],
  ['approved', 'Open'],
  ['pending', 'Waiting'],
  ['suspended', 'Closed by Creed'],
] as const

const state = (s: ShopRow): { tone: Tone; text: string } =>
  s.status === 'suspended'
    ? { tone: 'danger', text: 'Closed by Creed' }
    : s.status === 'pending'
      ? { tone: 'warning', text: s.pending ? 'Waiting for you' : 'Not open yet' }
      : s.temporarily_closed
        ? { tone: 'neutral', text: 'Taking a break' }
        : s.open_now
          ? { tone: 'success', text: 'Open now' }
          : { tone: 'neutral', text: 'Closed at this hour' }

export default async function Shops({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; show?: string; page?: string }>
}) {
  const sp = await searchParams
  const q = (sp.q ?? '').trim().slice(0, 60)
  const tab = TABS.find(([k]) => k === sp.show)?.[0] ?? 'all'
  const page = pageParam(sp.page)
  const [found, me] = await Promise.all([
    listShops(q, tab === 'all' ? null : tab, page),
    loadPrincipal(),
  ])
  if (!found) return <ErrorState>The shops could not be read.</ErrorState>
  const { counts, rows } = found
  const admin = me.roles.includes('platform_admin')
  const featured = admin ? await featuredShops() : null
  return (
    <>
      <PageHeader
        title="Shops"
        subtitle="Sales and orders are of the last 30 days. Up to six featured shops come first on the home page and in the lists."
        actions={
          admin && (
            <ButtonLink href="/admin/invites" variant="secondary">
              Invite a shop
            </ButtonLink>
          )
        }
      />
      <LinkTabs
        label="Shops"
        active={tab}
        tabs={TABS.map(([k, l]) => ({
          key: k,
          label: l,
          count: counts[k],
          href: `/admin/vendors${k === 'all' ? '' : `?show=${k}`}`,
        }))}
      />
      <SearchBar
        action="/admin/vendors"
        q={q}
        label="Find a shop"
        placeholder="Name of the shop, owner or phone"
        hidden={{ show: tab === 'all' ? undefined : tab }}
      />
      <DataTable
        caption="Shops"
        rows={rows}
        rowKey={(s) => s.id}
        empty={
          <EmptyState title={q ? 'No shop found' : 'No shops here'} icon="store">
            {q ? 'Try a shorter word.' : undefined}
          </EmptyState>
        }
        columns={[
          {
            header: 'Shop',
            cell: (s) => (
              <>
                <Link
                  href={`/admin/vendors/${s.id}`}
                  className="font-bold text-brand-700 hover:underline"
                >
                  {s.name}
                </Link>
                <span className="block text-sm text-muted">
                  {[s.owner_name, s.area].filter(Boolean).join(', ')}
                </span>
              </>
            ),
          },
          {
            header: 'Now',
            cell: (s) => {
              const w = state(s)
              return <Badge tone={w.tone}>{w.text}</Badge>
            },
          },
          { header: 'Items', align: 'right', cell: (s) => s.items },
          { header: 'Orders', align: 'right', cell: (s) => s.orders },
          {
            header: 'Sales',
            align: 'right',
            cell: (s) => (s.sales_kobo === null ? '' : formatNaira(s.sales_kobo)),
          },
          {
            header: 'Stars',
            align: 'right',
            cell: (s) =>
              s.rating_count > 0 ? (
                `${Number(s.rating).toFixed(1)} (${s.rating_count})`
              ) : (
                <span className="text-muted">None yet</span>
              ),
          },
          {
            header: 'Delivers',
            hideOnPhone: true,
            cell: (s) => (s.delivery_by === 'shop' ? 'Itself' : 'With Creed'),
          },
          ...(featured
            ? [
                {
                  header: 'Home page',
                  cell: (s: ShopRow) => {
                    const on = featured.includes(s.id)
                    if (!on && s.status !== 'approved') return null
                    return (
                      <ActionForm
                        key={`${s.id}-${on}`}
                        action={featureShopAction}
                        submitLabel={on ? 'Stop featuring' : 'Feature'}
                        variant="secondary"
                        size="sm"
                        announce
                      >
                        <input type="hidden" name="vendorId" value={s.id} />
                        <input type="hidden" name="on" value={on ? 'no' : 'yes'} />
                      </ActionForm>
                    )
                  },
                },
              ]
            : []),
        ]}
      />
      <Pager
        basePath="/admin/vendors"
        page={page}
        hasMore={rows.length === ADMIN_PAGE_SIZE}
        params={{ q: q || undefined, show: tab === 'all' ? undefined : tab }}
      />
    </>
  )
}
