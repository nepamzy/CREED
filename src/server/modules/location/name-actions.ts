'use server'

import { z } from 'zod'
import { crowdLimit, rateLimit } from '@/server/modules/identity-and-access/security'
import { gate } from '@/server/modules/shared/action-helpers'
import { askPlace, askPlaceName, type Place } from './name-place'

const point = z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) })

/** The words for where a signed-in person stands, after they allowed their location. Null when there are none. */
export async function namePlaceAction(lat: number, lng: number): Promise<string | null> {
  const at = point.safeParse({ lat, lng })
  if (!at.success) return null
  const g = await gate({ aal: 'aal2' })
  if ('state' in g) return null
  if (!(await rateLimit(`place-name:${g.who.userId}`, 3600, 30))) return null
  return askPlaceName(at.data)
}

// Kaduna and its edges. The map service is asked about nowhere else for somebody we do not know.
const here = z.object({ lat: z.number().min(9.8).max(11.3), lng: z.number().min(6.9).max(8.2) })

/**
 * For somebody who is opening a shop and has no account yet: what is where they stand. Open to visitors, so it is limited for one
 * internet address and, to keep the map service's daily allowance, for all visitors together.
 */
export async function namePlaceForShopAction(lat: number, lng: number): Promise<Place | null> {
  const at = here.safeParse({ lat, lng })
  if (!at.success) return null
  if (!(await crowdLimit('place-shop', 3600, 200))) return null
  if (!(await rateLimit('place-shop:all', 86_400, 400))) return null
  return askPlace(at.data)
}
