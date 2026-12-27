import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { HomeAddress } from '@/components/shop/home-address'
import { ButtonLink } from '@/components/ui/button'
import { PageHeader } from '@/components/ui/card'
import { listAddresses } from '@/server/modules/customer/addresses'
import { safeNextPath } from '@/server/modules/identity-and-access/policy'
import { currentArea } from '@/server/modules/location/areas'
import { listAreas } from '@/server/modules/shop/queries'

export const metadata: Metadata = { title: 'Your home address' }

/** Asked once, right after a customer opens an account. */
export default async function WelcomePage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>
}) {
  const next = safeNextPath((await searchParams).next)
  const [addresses, areas, area] = await Promise.all([listAddresses(), listAreas(), currentArea()])
  if (addresses.length > 0) redirect(next)
  return (
    <div className="mx-auto max-w-xl">
      <PageHeader
        title="Where is home?"
        subtitle="Pin your house once. When you order, you only tap Home."
      />
      <HomeAddress
        areas={areas}
        areaId={area?.id ?? null}
        mapKey={process.env.ARCGIS_API_KEY ?? null}
        next={next}
      />
      <ButtonLink href={next} variant="ghost" className="mt-3 w-full">
        Skip for now
      </ButtonLink>
    </div>
  )
}
