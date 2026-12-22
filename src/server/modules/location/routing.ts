import { distance } from '@/lib/shop-text'
import { haversineM, type LatLng } from './geo'

/**
 * How far and how long, without a paid map service. Roads are taken as 30% longer than the straight line, the same rule the database
 * uses for delivery prices, and the pace is that of a motorcycle in town traffic. It is a guess and is always shown as one.
 */
const ROAD = 1.3
const METRES_PER_MINUTE = 380 // about 23 km/h
export type TripEstimate = { distanceM: number; minutes: number }

export function estimateTrip(from: LatLng, to: LatLng): TripEstimate {
  const distanceM = Math.round(haversineM(from, to) * ROAD)
  return { distanceM, minutes: Math.max(2, Math.ceil(distanceM / METRES_PER_MINUTE) + 1) }
}

export const describeEstimate = (e: TripEstimate) => ({
  distance: `${distance(e.distanceM)} away`,
  eta: `about ${e.minutes} minutes`,
  note: 'This is our best guess. Traffic can change it.',
})
