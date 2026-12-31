'use client'
import { useRouter } from 'next/navigation'
import type { Area } from '@/server/modules/shop/types'
import { AddressForm } from './address-form'

/** The first place a new customer is asked for. */
export function HomeAddress({
  areas,
  areaId,
  mapKey,
  next,
}: {
  areas: Area[]
  areaId: string | null
  mapKey: string | null
  next: string
}) {
  const router = useRouter()
  return (
    <AddressForm
      areas={areas}
      areaId={areaId}
      mapKey={mapKey}
      submitLabel="Save my home"
      onSaved={() => router.push(next)}
    />
  )
}
