import type { Metadata } from 'next'
import { PageHeader } from '@/components/ui/card'
import { ErrorState } from '@/components/ui/states'
import { ItemForm } from '@/components/vendor/item-form'
import { itemFormData } from '@/server/modules/vendors-and-catalogue/item-page'
import { getMyVendor } from '@/server/modules/vendors-and-catalogue/vendor-queries'

export const metadata: Metadata = { title: 'Add an item' }

export default async function NewItem({
  searchParams,
}: {
  searchParams: Promise<{ name?: string }>
}) {
  const vendor = await getMyVendor()
  if (!vendor) return <ErrorState title="We could not load your shop" />
  const name = String((await searchParams).name ?? '').slice(0, 80)
  const { boost: _, ...data } = await itemFormData(vendor)
  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: 'Items', href: '/vendor/catalogue' }, { label: 'Add an item' }]}
        title="Add an item"
      />
      <ItemForm {...data} startName={name ? name[0]!.toUpperCase() + name.slice(1) : undefined} />
    </>
  )
}
