import type { Metadata } from 'next'
import Link from '@/components/ui/link'
import { PageHeader } from '@/components/ui/card'
import { DataTable } from '@/components/ui/data-table'
import { EmptyState } from '@/components/ui/states'
import { directionsUrl } from '@/lib/directions'
import { lagosDateTime } from '@/lib/time'
import { deliveryPlaces } from '@/server/modules/admin/queries'

export const metadata: Metadata = { title: 'Where orders arrived' }

const FROM: Record<string, string> = {
  rider_phone: 'The rider’s phone',
  delivery_point: 'The pin of the address',
  none: 'No place was saved',
}

export default async function DeliveryPlaces() {
  const rows = await deliveryPlaces()
  return (
    <>
      <PageHeader
        title="Where orders arrived"
        subtitle="The place where each parcel was handed over, saved at that moment. It helps when someone says it never came."
      />
      <DataTable
        caption="Places where orders arrived"
        rows={rows}
        rowKey={(r) => r.order_id}
        empty={
          <EmptyState title="Nothing yet" icon="map">
            Each finished delivery shows here.
          </EmptyState>
        }
        columns={[
          {
            header: 'Order',
            cell: (r) => (
              <>
                <Link
                  href={`/admin/orders/${r.order_id}`}
                  className="nums font-bold text-brand-700 hover:underline"
                >
                  {r.order_number ?? 'Open'}
                </Link>
                <span className="block text-sm text-muted">{lagosDateTime(r.recorded_at)}</span>
              </>
            ),
          },
          { header: 'Shop', cell: (r) => r.vendor_name ?? '' },
          { header: 'Rider', cell: (r) => r.rider_name ?? '' },
          { header: 'Address', cell: (r) => r.point_label ?? '' },
          { header: 'Known from', hideOnPhone: true, cell: (r) => FROM[r.source] ?? r.source },
          {
            header: '',
            cell: (r) =>
              r.lat !== null && r.lng !== null ? (
                <a
                  href={directionsUrl({ lat: r.lat, lng: r.lng })}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-bold text-brand-700 underline underline-offset-4"
                >
                  Map
                </a>
              ) : null,
          },
        ]}
      />
    </>
  )
}
