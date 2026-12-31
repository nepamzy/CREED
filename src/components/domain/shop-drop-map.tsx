'use client'
import { useState } from 'react'
import { usePoll } from '@/lib/pulse'
import { LiveMap, type MapPin } from './live-map'
import { TripAhead, hereHeader, useHere, useTrip } from './trip-ahead'

type Point = { lat: number; lng: number }
type DropMap =
  | { active: false }
  | {
      active: true
      shop: Point
      destination: Point & { label: string | null; approximate: boolean }
    }

/** For a shop that brings an order itself: the address on a map, and the fastest road there from where this phone is. */
export function ShopDropMap({ orderId, mapKey }: { orderId: string; mapKey?: string | null }) {
  const [m, setM] = useState<DropMap | null>(null)
  const { here: me, at } = useHere()
  const trip = useTrip()

  usePoll(async () => {
    setM(await trip.read<DropMap>(`/api/vendor/orders/${orderId}/drop-map`, hereHeader(at.current)))
  }, 8)

  if (!m?.active) return null
  const { destination, shop } = m
  const pins: MapPin[] = [
    {
      id: 'destination',
      lat: destination.lat,
      lng: destination.lng,
      label: destination.label ?? 'The address',
      radiusM: destination.approximate ? 700 : undefined,
    },
    me ? { id: 'me', ...me, label: 'You' } : { id: 'shop', ...shop, label: 'Your shop' },
  ]
  const way = trip.ready ? trip.ahead(me ?? shop, destination) : null
  return (
    <div className="space-y-1.5">
      <LiveMap
        pins={pins}
        lines={way?.lines}
        mapKey={mapKey}
        label="Map of the way to the customer"
        size="medium"
      />
      {way && <TripAhead way={way} vehicle={trip.vehicle} />}
      {destination.approximate && (
        <p className="text-sm text-muted">
          There is no pin for this address, only the area. Call when you are close.
        </p>
      )}
    </div>
  )
}
