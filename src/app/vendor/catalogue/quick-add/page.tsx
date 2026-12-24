import type { Metadata } from 'next'
import Link from '@/components/ui/link'
import { ButtonLink } from '@/components/ui/button'
import { PageHeader } from '@/components/ui/card'
import { EmptyState, ErrorState } from '@/components/ui/states'
import { PickList } from '@/components/vendor/pick-list'
import { startersFor } from '@/lib/starter-catalogue'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { getMyVendor } from '@/server/modules/vendors-and-catalogue/vendor-queries'

export const metadata: Metadata = { title: 'Add from our list' }

export default async function QuickAdd() {
  const vendor = await getMyVendor()
  if (!vendor) return <ErrorState title="We could not load your shop" />
  const items = startersFor(
    vendor.category_slugs?.length ? vendor.category_slugs : vendor.category_slug,
  )
  const { data } = await (
    await createSupabaseServerClient()
  )
    .from('products')
    .select('name')
    .eq('vendor_id', vendor.id)
    .eq('status', 'active')
  const names = ((data ?? []) as { name: string }[]).map((p) => p.name.toLowerCase())
  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: 'Items', href: '/vendor/catalogue' }, { label: 'Our list' }]}
        title="Add from our list"
        subtitle="Type your price next to what you sell. The name, the words and the photo are ready, and you can change them later."
      />
      {items.length === 0 ? (
        <EmptyState
          icon="clipboard"
          title="We have no list for your kind of shop yet"
          action={<ButtonLink href="/vendor/catalogue/new">Add your own item</ButtonLink>}
        >
          Your own photos and prices work just as well.
        </EmptyState>
      ) : (
        <>
          <p className="mb-6">
            Do you sell other things too?{' '}
            <Link href="/vendor/profile#categories" className="font-bold text-brand-700 underline">
              Add them to what you sell
            </Link>{' '}
            and this list grows.
          </p>
          <PickList items={items} onSale={names} />
        </>
      )}
    </>
  )
}
