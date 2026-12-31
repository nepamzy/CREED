'use client'
import { useState } from 'react'
import { Icon } from '@/components/ui/icons'
import { usePoll } from '@/lib/pulse'
import { LiveMap } from './live-map'
import { TripAhead, hereHeader, useHere, useTrip } from './trip-ahead'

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
  const { here, at } = useHere()
  const trip = useTrip()
  usePoll(async () => {
    setM(await trip.read<PickupMap>(`/api/orders/${orderId}/pickup-map`, hereHeader(at.current)))
  }, 10)

  if (!m || !m.active) return null
  const way = trip.ready && here && m.shop ? trip.ahead(here, m.shop) : null
  return (
    <div className="space-y-3">
      {m.shop && (
        <LiveMap
          pins={[
            { id: 'shop', lat: m.shop.lat, lng: m.shop.lng, label: m.shop_name },
            ...(here ? [{ id: 'me' as const, ...here, label: 'You' }] : []),
          ]}
          lines={way?.lines}
          mapKey={mapKey}
          label={`Map showing ${m.shop_name}`}
          size="medium"
        />
      )}
      {way && <TripAhead way={way} vehicle={null} />}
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
