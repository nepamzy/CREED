'use client'
import { useEffect, useState } from 'react'
import { LiveMap, type MapPin } from './live-map'

type RiderMap =
  | { active: false }
  | {
      active: true
      rider_name: string | null
      rider: { lat: number; lng: number; age_seconds: number; stale: boolean } | null
      shop: { lat: number; lng: number } | null
    }

/** For the shop, while a rider is on the way to collect: both on one map. */
export function ShopRiderMap({ orderId, mapKey }: { orderId: string; mapKey?: string | null }) {
  const [m, setM] = useState<RiderMap | null>(null)
  useEffect(() => {
    let stop = false
    const load = async () => {
      try {
        const r = await fetch(`/api/vendor/orders/${orderId}/rider-map`, { cache: 'no-store' })
        if (r.ok && !stop) setM((await r.json()) as RiderMap)
      } catch {
        /* the next poll tries again */
      }
    }
    void load()
    const id = setInterval(load, 8_000)
    return () => {
      stop = true
      clearInterval(id)
    }
  }, [orderId])

  if (!m || !m.active || !m.rider) return null
  const who = m.rider_name ?? 'The rider'
  const pins: MapPin[] = []
  if (m.shop) pins.push({ id: 'shop', lat: m.shop.lat, lng: m.shop.lng, label: 'Your shop' })
  pins.push({ id: 'rider', lat: m.rider.lat, lng: m.rider.lng, label: who })
  return (
    <div className="space-y-1.5">
      <LiveMap pins={pins} mapKey={mapKey} label={`Map with ${who} and your shop`} height={220} />
      <p className="text-sm text-muted">
        {m.rider.stale
          ? `${who} was here ${Math.max(1, Math.round(m.rider.age_seconds / 60))} min ago.`
          : `${who} is on the way to you.`}
      </p>
    </div>
  )
}
