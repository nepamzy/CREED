'use server'

import { z } from 'zod'
import { rateLimit } from '@/server/modules/identity-and-access/security'
import { gate } from '@/server/modules/shared/action-helpers'
import { askPlaceName } from './name-place'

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
