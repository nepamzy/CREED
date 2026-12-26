import 'server-only'
import { z } from 'zod'
import type { LatLng } from './geo'

const pair = z.tuple([z.coerce.number().min(-90).max(90), z.coerce.number().min(-180).max(180)])

/** Sent in a header, so that where somebody is never lands in a list of addresses that were opened. */
export function atHeader(req: Request): LatLng | null {
  const at = pair.safeParse(req.headers.get('x-at')?.split(','))
  return at.success ? { lat: at.data[0], lng: at.data[1] } : null
}
