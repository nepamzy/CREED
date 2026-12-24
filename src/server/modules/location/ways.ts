import 'server-only'
import { createSupabaseServiceClient } from '@/lib/supabase/service'
import { rateLimit } from '@/server/modules/identity-and-access/security'
import { lost, type Ways } from '@/lib/way'
import { haversineM, type LatLng } from './geo'
import { askRoads, roadsKnown } from './roads'

/** `ways` is left out when the phone already has these: the line is the heavy part of the answer. */
export type WayAnswer = { made: number | null; vehicle: string | null; ways?: Ways | null }

/**
 * The way of one running delivery. Only call it after the database has shown this person the map of this delivery. It is asked for once,
 * kept with the trip, and asked again only when the rider takes another road.
 */
export async function wayFor(
  trip: { order: string } | { assignment: string },
  stage: 'to_shop' | 'to_customer',
  from: LatLng,
  to: LatLng,
  known: string | null,
): Promise<WayAnswer | null> {
  const db = createSupabaseServiceClient()
  const { data } = await db.rpc('trip_way', {
    p_order: 'order' in trip ? trip.order : null,
    p_assignment: 'assignment' in trip ? trip.assignment : null,
    p_stage: stage,
  })
  if (!data) return null
  const t = data as {
    order_id: string
    vehicle: string | null
    ways: Ways | null
    made: number | null
  }
  let { ways, made } = t
  if (
    roadsKnown() &&
    haversineM(from, to) > 80 &&
    (!ways || lost(ways, from, t.vehicle)) &&
    (await db.rpc('trip_way_ask', { p_order: t.order_id, p_stage: stage })).data === true
  ) {
    const [cars, feet] = await Promise.all([
      askRoads('driving-car', from, to, { choices: true }),
      askRoads('foot-walking', from, to),
    ])
    if (cars?.length || feet?.length) {
      const next: Ways = { ways: cars?.length ? cars : feet!, foot: feet?.[0] ?? null }
      const saved = await db.rpc('trip_way_save', {
        p_order: t.order_id,
        p_stage: stage,
        p_ways: next,
      })
      if (!saved.error) [ways, made] = [next, saved.data as number]
    }
  }
  return {
    made,
    vehicle: t.vehicle,
    ...(made !== null && String(made) === known ? {} : { ways }),
  }
}

/**
 * Before a bill is made: how long is the road from each shop in the cart to this address? The database writes it down, so the same road
 * is not asked twice and the price stays the same from the first look to the payment.
 */
export async function learnRoads(user: string, address: string) {
  if (!roadsKnown()) return
  const db = createSupabaseServiceClient()
  const { data } = await db.rpc('roads_wanted', { p_user: user, p_address: address })
  const wanted = (data ?? []) as { from: LatLng; to: LatLng }[]
  // one person cannot use up everybody's allowance with address after address
  if (wanted.length === 0 || !(await rateLimit(`roads:${user}`, 86_400, 40))) return
  await Promise.all(
    wanted.slice(0, 8).map(async ({ from, to }) => {
      const found = await askRoads('driving-car', from, to, { wait: 2500 })
      await db.rpc('road_learned', {
        p_lat1: from.lat,
        p_lng1: from.lng,
        p_lat2: to.lat,
        p_lng2: to.lng,
        p_metres: found?.length ? Math.min(...found.map((w) => w.metres)) : null,
      })
    }),
  )
}
