import type { Metadata } from 'next'
import { AddressBook } from '@/components/shop/address-book'
import { PageHeader } from '@/components/ui/card'
import { listAddresses } from '@/server/modules/customer/addresses'
import { currentArea } from '@/server/modules/location/areas'
import { listAreas } from '@/server/modules/shop/queries'

export const metadata: Metadata = { title: 'My addresses' }

export default async function AddressesPage() {
  const [addresses, areas, area] = await Promise.all([listAddresses(), listAreas(), currentArea()])
  return (
    <>
      <PageHeader
        title="My addresses"
        breadcrumbs={[{ label: 'Account', href: '/account' }, { label: 'My addresses' }]}
      />
      <AddressBook
        addresses={addresses}
        areas={areas}
        areaId={area?.id ?? null}
        mapKey={process.env.ARCGIS_API_KEY ?? null}
      />
    </>
  )
}
