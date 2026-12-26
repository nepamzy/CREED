import 'server-only'
import { z } from 'zod'
import { roadsConfig } from '@/lib/env'
import { thin, type Way } from '@/lib/way'
import type { LatLng } from './geo'

/**
 * Asks openrouteservice for the way by road. It gets two points on the map and nothing else: no name, no order, no phone. It is asked
 * by this server and never by a phone, so it does not see who looks. Every failure is null, and then a guess is shown instead.
 */
const answer = z.object({
  features: z
    .array(
      z.object({
        geometry: z.object({
          coordinates: z
            .array(z.tuple([z.number(), z.number()]).rest(z.number()))
            .min(2)
            .max(20_000),
        }),
        properties: z.object({
          // left out by the service when they are zero
          summary: z.object({ distance: z.number().default(0), duration: z.number().default(0) }),
        }),
      }),
    )
    .min(1),
})

export const roadsKnown = () => roadsConfig() !== null

export async function askRoads(
  by: 'driving-car' | 'foot-walking',
  from: LatLng,
  to: LatLng,
  { choices = false, wait = 4000 } = {},
): Promise<Way[] | null> {
  const cfg = roadsConfig()
  if (!cfg) return null
  try {
    const res = await fetch(`${cfg.baseUrl}/v2/directions/${by}/geojson`, {
      method: 'POST',
      headers: { authorization: cfg.key, 'content-type': 'application/json' },
      body: JSON.stringify({
        coordinates: [
          [from.lng, from.lat],
          [to.lng, to.lat],
        ],
        instructions: false,
        ...(choices && {
          alternative_routes: { target_count: 3, weight_factor: 1.6, share_factor: 0.6 },
        }),
      }),
      cache: 'no-store',
      signal: AbortSignal.timeout(wait),
    })
    if (!res.ok) {
      // the number only: a wrong key (401, 403) and an empty allowance (429) look the same on the map
      console.error(`roads: the map service answered ${res.status}`)
      return null
    }
    const { features } = answer.parse(await res.json())
    return features
      .map((f) => ({
        line: thin(
          f.geometry.coordinates.map(([lng, lat]) => [
            Math.round(lat * 1e5) / 1e5,
            Math.round(lng * 1e5) / 1e5,
          ]),
        ),
        metres: Math.round(f.properties.summary.distance),
        seconds: Math.round(f.properties.summary.duration),
      }))
      .filter((w) => w.metres > 0)
      .sort((a, b) => a.seconds - b.seconds)
  } catch {
    console.error('roads: the map service did not answer')
    return null
  }
}
