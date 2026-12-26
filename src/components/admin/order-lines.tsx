import Link from '@/components/ui/link'
import { OrderStatusPill } from '@/components/domain/order-status'
import { formatNaira } from '@/lib/money'
import { lagosDateTime } from '@/lib/time'
import type { OrderLine } from '@/server/modules/admin/queries'

/** Orders one under the other; tapping one opens it. */
export function OrderLines({ rows, empty }: { rows: OrderLine[]; empty: string }) {
  if (rows.length === 0)
    return <p className="rounded-[1.35rem] bg-surface px-4 py-8 text-center text-muted">{empty}</p>
  return (
    <ul className="overflow-hidden rounded-[1.35rem] border border-line bg-card">
      {rows.map((o) => (
        <li key={o.id} className="border-line not-first:border-t">
          <Link
            href={`/admin/orders/${o.id}`}
            className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1.5 px-4 py-3 hover:bg-surface sm:grid-cols-[minmax(0,1fr)_auto_7.5rem] sm:px-5"
          >
            <span className="min-w-0">
              <span className="nums block font-bold">{o.order_number}</span>
              <span className="block truncate text-sm text-muted">
                {[o.vendor_name, o.area].filter(Boolean).join(', ') || lagosDateTime(o.created_at)}
              </span>
            </span>
            <span className="max-sm:order-last max-sm:col-span-2">
              <OrderStatusPill code={o.status} atDoor={o.payment_timing === 'on_delivery'} />
            </span>
            <span className="text-right">
              <span className="nums block font-bold">{formatNaira(o.total_kobo)}</span>
              {(o.vendor_name || o.area) && (
                <span className="nums block text-sm text-muted">
                  {lagosDateTime(o.created_at).replace(/ \d{4},/, ',')}
                </span>
              )}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  )
}
