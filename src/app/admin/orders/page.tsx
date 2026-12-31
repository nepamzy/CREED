import type { Metadata } from 'next'
import Link from '@/components/ui/link'
import { OrderStatusPill } from '@/components/domain/order-status'
import { PageHeader } from '@/components/ui/card'
import { DataTable } from '@/components/ui/data-table'
import { LinkTabs, SearchBar } from '@/components/ui/list-controls'
import { Pager } from '@/components/ui/pager'
import { EmptyState } from '@/components/ui/states'
import { formatNaira } from '@/lib/money'
import { lagosDateTime } from '@/lib/time'
import { pageParam } from '@/server/modules/engagement/queries'
import { customerNamesFor, listOrdersPage } from '@/server/modules/orders-and-state-machine/queries'
import { listAreas } from '@/server/modules/shop/queries'

export const metadata: Metadata = { title: 'Orders' }

const TABS: { key: string; label: string; statuses?: string[]; finished?: boolean }[] = [
  { key: 'all', label: 'All' },
  { key: 'open', label: 'Not finished', finished: false },
  {
    key: 'shop',
    label: 'With the shop',
    statuses: ['PAID', 'VENDOR_REVIEW', 'ACCEPTED', 'PREPARING', 'READY'],
  },
  {
    key: 'road',
    label: 'With a rider',
    statuses: [
      'AWAITING_RIDER',
      'RIDER_ASSIGNED',
      'PICKED_UP_BY_RIDER',
      'EN_ROUTE',
      'ARRIVAL_DETECTED',
      'AWAITING_RECIPIENT_PROOF',
    ],
  },
  { key: 'trouble', label: 'Needs a decision', statuses: ['DISPUTED', 'REFUND_PENDING'] },
  { key: 'stopped', label: 'Stopped', statuses: ['CANCELLED', 'REFUNDED'] },
  { key: 'done', label: 'Finished', statuses: ['COMPLETED', 'PARTIALLY_REFUNDED'] },
]

export default async function AdminOrders({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; show?: string; page?: string }>
}) {
  const sp = await searchParams
  const q = (sp.q ?? '').replace(/[^A-Za-z0-9 -]/g, '').slice(0, 30)
  const tab = TABS.find((t) => t.key === sp.show) ?? TABS[0]!
  const page = pageParam(sp.page)
  const [{ orders, hasMore }, areas] = await Promise.all([
    listOrdersPage({
      page,
      pageSize: 25,
      q,
      wide: true,
      ...(tab.statuses ? { statuses: tab.statuses } : {}),
      ...(tab.finished === undefined ? {} : { finished: tab.finished }),
    }),
    listAreas(),
  ])
  const names = await customerNamesFor(orders.map((o) => o.customer_id))
  const area = new Map(areas.map((a) => [a.id, a.name]))
  const show = tab.key === 'all' ? undefined : tab.key
  return (
    <>
      <PageHeader title="Orders" subtitle="Every order on Creed, the newest first." />
      <LinkTabs
        label="Orders"
        active={tab.key}
        tabs={TABS.map((t) => ({
          key: t.key,
          label: t.label,
          href: `/admin/orders${t.key === 'all' ? '' : `?show=${t.key}`}`,
        }))}
      />
      <SearchBar
        action="/admin/orders"
        q={q}
        label="Find an order"
        placeholder="Order, report or shop"
        hidden={{ show }}
      />
      <DataTable
        caption="Orders"
        rows={orders}
        rowKey={(o) => o.id}
        empty={
          <EmptyState title={q ? 'No order found' : 'No orders here'} icon="receipt">
            {q ? 'Type a part of an order or report number, or of a shop’s name.' : undefined}
          </EmptyState>
        }
        columns={[
          {
            header: 'Order',
            cell: (o) => (
              <>
                <Link
                  href={`/admin/orders/${o.id}`}
                  className="nums font-bold text-brand-700 hover:underline"
                >
                  {o.order_number}
                </Link>
                <span className="block text-sm text-muted">{lagosDateTime(o.created_at)}</span>
              </>
            ),
          },
          {
            header: 'Now',
            cell: (o) => (
              <OrderStatusPill code={o.status} atDoor={o.payment_timing === 'on_delivery'} />
            ),
          },
          { header: 'Customer', cell: (o) => names.get(o.customer_id) ?? 'A customer' },
          { header: 'Shop', cell: (o) => o.vendor_name },
          {
            header: 'Goes to',
            cell: (o) =>
              o.fulfilment === 'pickup'
                ? 'Collected at the shop'
                : ((o.area_id && area.get(o.area_id)) ?? o.delivery_point_label ?? ''),
          },
          { header: 'Sum', align: 'right', cell: (o) => formatNaira(o.total_kobo) },
        ]}
      />
      <Pager
        basePath="/admin/orders"
        page={page}
        hasMore={hasMore}
        params={{ q: q || undefined, show }}
      />
    </>
  )
}
