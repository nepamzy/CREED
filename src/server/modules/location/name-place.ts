import 'server-only'
import { z } from 'zod'
import { roadsConfig } from '@/lib/env'
import type { LatLng } from './geo'

/**
 * Asks the map service what is at a point, to fill in an address for the person standing there. It gets the point and nothing else.
 * Every failure is null, and then the person types the street themself.
 */
const answer = z.object({
  features: z
    .array(
      z.object({
        properties: z.object({
          name: z.string().optional(),
          street: z.string().optional(),
          housenumber: z.string().optional(),
          district: z.string().optional(),
          locality: z.string().optional(),
        }),
      }),
    )
    .min(1),
})

export function placeWords(p: {
  name?: string
  street?: string
  housenumber?: string
  neighbourhood?: string
}): string | null {
  const street = p.street && [p.housenumber, p.street].filter(Boolean).join(' ')
  const words = [street || p.name, p.neighbourhood].filter(Boolean)
  return [...new Set(words)].join(', ').slice(0, 160) || null
}

export type Place = { words: string | null; number: string | null }

export async function askPlaceName(at: LatLng, wait = 4000): Promise<string | null> {
  return (await askPlace(at, wait))?.words ?? null
}

/** The words for a point, and the number on the door when the map knows one. */
export async function askPlace(at: LatLng, wait = 4000): Promise<Place | null> {
  const cfg = roadsConfig()
  if (!cfg) return null
  try {
    const url = `${cfg.placesUrl}/reverse?lat=${at.lat}&lon=${at.lng}&limit=1`
    const res = await fetch(url, {
      headers: { authorization: cfg.key },
      cache: 'no-store',
      signal: AbortSignal.timeout(wait),
    })
    if (!res.ok) {
      console.error(`places: the map service answered ${res.status}`)
      return null
    }
    const found = answer.parse(await res.json()).features[0]!.properties
    const words = placeWords({ ...found, neighbourhood: found.district ?? found.locality })
    return { words, number: found.housenumber?.trim().slice(0, 40) || null }
  } catch {
    console.error('places: the map service did not answer')
    return null
  }
}
