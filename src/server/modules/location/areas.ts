import 'server-only'
import { cookies } from 'next/headers'
import { cache } from 'react'
import { SESSION_COOKIE_OPTIONS } from '@/lib/supabase/shared'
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

/** Remembers the area for a year. Only a server action can do this. */
export async function rememberArea(area: string): Promise<void> {
  const store = await cookies()
  store.set(AREA_COOKIE, area, { ...SESSION_COOKIE_OPTIONS, maxAge: 60 * 60 * 24 * 365 })
}

/** Somebody who has not chosen an area shops from where their address is. A choice they made stays as it is. */
export async function guessArea(area: string): Promise<void> {
  if (!(await currentArea())) await rememberArea(area)
}
