import 'server-only'
import { cookies } from 'next/headers'
import { cache } from 'react'
import { listAreas } from '@/server/modules/shop/queries'
import type { Area } from '@/server/modules/shop/types'

export const AREA_COOKIE = 'creed_area'

/**
 * The area of Kaduna this visitor shops from. Chosen in the header, kept in a cookie, used only to work out distance and delivery
 * price while browsing; the order itself uses the address picked at checkout.
 */
export const currentArea = cache(async (): Promise<Area | null> => {
  const id = (await cookies()).get(AREA_COOKIE)?.value
  if (!id) return null
  return (await listAreas()).find((a) => a.id === id) ?? null
})
