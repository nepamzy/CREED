'use client'
import { useEffect, useState } from 'react'
import { Icon } from '@/components/ui/icons'
import { LiveMap } from './live-map'

type PickupMap =
  | { active: false }
  | {
      active: true
      shop_name: string
      address: string | null
      shop: { lat: number; lng: number; age_seconds: number } | null
    }

/** For a customer collecting their own order: a map with the shop's position (the shop's phone shares it automatically). */
export function PickupShopMap({ orderId, mapKey }: { orderId: string; mapKey?: string | null }) {
  const [m, setM] = useState<PickupMap | null>(null)
  useEffect(() => {
    let stop = false
    const load = async () => {
      try {
        const r = await fetch(`/api/orders/${orderId}/pickup-map`, { cache: 'no-store' })
        if (r.ok && !stop) setM((await r.json()) as PickupMap)
      } catch {
        /* the next poll tries again */
      }
    }
    void load()
    const id = setInterval(load, 20_000)
    return () => {
      stop = true
      clearInterval(id)
    }
  }, [orderId])

  if (!m || !m.active) return null
  return (
    <div className="space-y-3">
      {m.shop && (
        <LiveMap
          pins={[{ id: 'shop', lat: m.shop.lat, lng: m.shop.lng, label: m.shop_name }]}
          mapKey={mapKey}
          label={`Map showing ${m.shop_name}`}
          height={260}
        />
      )}
      <p>
        <b className="block">{m.shop_name}</b>
        {m.address ?? 'The shop has not written down its address yet.'}
      </p>
      {m.shop && (
        <a
          href={`https://www.google.com/maps/dir/?api=1&destination=${m.shop.lat},${m.shop.lng}`}
          target="_blank"
          rel="noopener noreferrer"
          className="touch-target inline-flex items-center gap-2 font-bold text-brand-700 hover:underline"
        >
          <Icon name="map" size={20} /> Show me the way
        </a>
      )}
    </div>
  )
}
