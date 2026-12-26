'use client'
import { useState } from 'react'
import { usePoll } from '@/lib/pulse'
import { LiveMap, type MapPin } from './live-map'
import { TripAhead, useTrip } from './trip-ahead'

export type RiderMap =
  | { active: false }
  | {
      active: true
      rider_name: string | null
      rider: { lat: number; lng: number; age_seconds: number; stale: boolean } | null
      shop: { lat: number; lng: number } | null
    }

/**
 * For the shop, while a rider is on the way to collect: both on one map. The first position comes with the page and the last one
 * stays when the phone goes quiet, so the map does not come and go above the box the rider signs in.
 */
export function ShopRiderMap({
  orderId,
  first,
  mapKey,
}: {
  orderId: string
  first: RiderMap | null
  mapKey?: string | null
}) {
  const [m, setM] = useState<RiderMap | null>(first)
  const trip = useTrip()
  usePoll(async () => {
    const now = await trip.read<RiderMap>(`/api/vendor/orders/${orderId}/rider-map`)
    setM((last) =>
      now.active && !now.rider && last?.active && last.rider
        ? { ...last, rider: { ...last.rider, stale: true } }
        : now,
    )
  }, 8)

  if (!m || !m.active || !m.rider) return null
  const who = m.rider_name ?? 'The rider'
  const pins: MapPin[] = []
  if (m.shop) pins.push({ id: 'shop', lat: m.shop.lat, lng: m.shop.lng, label: 'Your shop' })
  pins.push({ id: 'rider', lat: m.rider.lat, lng: m.rider.lng, label: who })
  const way = trip.ready && m.shop ? trip.ahead(m.rider, m.shop) : null
  return (
    <div className="space-y-1.5">
      <LiveMap
        lines={way?.lines}
        pins={pins}
        mapKey={mapKey}
        label={`Map with ${who} and your shop`}
        size="small"
      />
      <p className="text-sm text-muted">
        {m.rider.stale
          ? `${who} was here ${Math.max(1, Math.round(m.rider.age_seconds / 60))} min ago.`
          : `${who} is on the way to you.`}
      </p>
      {way && <TripAhead way={way} vehicle={trip.vehicle} />}
    </div>
  )
}
