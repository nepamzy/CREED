import type { Metadata } from 'next'
import Link from '@/components/ui/link'
import { PageHeader } from '@/components/ui/card'
import { DataTable } from '@/components/ui/data-table'
import { Figures } from '@/components/ui/figures'
import { EmptyState, ErrorState } from '@/components/ui/states'
import { formatNaira } from '@/lib/money'
import { adminSettlement } from '@/server/modules/settlement/queries'

export const metadata: Metadata = { title: 'Commission' }

export default async function Commission() {
  const s = await adminSettlement()
  if (!s) return <ErrorState>The commission could not be read.</ErrorState>
  const t = s.totals
  return (
    <>
      <PageHeader
        title="Commission"
        subtitle="What Creed kept from every finished order since the beginning."
      />
      <Figures
        items={[
          {
            label: 'Commission',
            value: formatNaira(t.commission_kobo - t.commission_reversed_kobo),
          },
          { label: 'Items sold for', value: formatNaira(t.gross_sales_kobo) },
          { label: 'Finished orders', value: t.orders },
          {
            label: 'Given back with refunds',
            value: formatNaira(t.commission_reversed_kobo),
          },
        ]}
      />
      <DataTable
        caption="Commission by shop"
        rows={s.vendors}
        rowKey={(v) => v.vendor_id}
        empty={
          <EmptyState title="No finished orders yet" icon="coins">
            When the first order is finished, it shows here.
          </EmptyState>
        }
        columns={[
          {
            header: 'Shop',
            cell: (v) => (
              <Link
                href={`/admin/vendors/${v.vendor_id}`}
                className="font-bold text-brand-700 hover:underline"
              >
                {v.vendor_name}
              </Link>
            ),
          },
          { header: 'Orders', align: 'right', cell: (v) => v.orders },
          {
            header: 'Items sold for',
            align: 'right',
            cell: (v) => formatNaira(v.gross_sales_kobo),
          },
          { header: 'Creed kept', align: 'right', cell: (v) => formatNaira(v.commission_kobo) },
          { header: 'The shop earned', align: 'right', cell: (v) => formatNaira(v.payable_kobo) },
        ]}
      />
    </>
  )
}
