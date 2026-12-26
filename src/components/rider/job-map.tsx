'use client'
import { useState, type ReactNode } from 'react'
import { LiveMap, type MapPin } from '@/components/domain/live-map'
import { TripAhead, useTrip } from '@/components/domain/trip-ahead'
import { Button } from '@/components/ui/button'
import { Icon } from '@/components/ui/icons'
import { usePoll } from '@/lib/pulse'

type Point = { lat: number; lng: number; approximate?: boolean }
type Map =
  | { active: false }
  | {
      active: true
      stage: 'to_shop' | 'to_customer'
      shop_name: string
      shop: Point | null
      destination: (Point & { label: string | null }) | null
      rider: { lat: number; lng: number; age_seconds: number } | null
      customer: {
        lat: number
        lng: number
        accuracy_m?: number
        age_seconds: number
        stale: boolean
      } | null
    }

/** The rider, where they are going, and the customer when they share where they are. */
export function JobMap({
  assignmentId,
  mapKey,
  open = false,
  children,
}: {
  assignmentId: string
  mapKey?: string | null
  /** The buttons that belong next to "Show the map". */
  children: ReactNode
  /** The first delivery shows its map straight away; the others when asked, to save the rider's data. */
  open?: boolean
}) {
  const [shown, show] = useState(open)
  const [m, setM] = useState<Map | null>(null)
  const trip = useTrip()
  usePoll(
    async () => {
      setM(await trip.read<Map>(`/api/rider/jobs/${assignmentId}/map`))
    },
    8,
    shown,
  )

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {children}
        {!shown && (
          <Button type="button" variant="secondary" onClick={() => show(true)}>
            <Icon name="target" size={20} /> Show the map
          </Button>
        )}
      </div>
      {shown && <Drawn m={m} trip={trip} mapKey={mapKey} />}
    </div>
  )
}

function Drawn({
  m,
  trip,
  mapKey,
}: {
  m: Map | null
  trip: ReturnType<typeof useTrip>
  mapKey?: string | null
}) {
  if (!m) return <div className="creed-skeleton h-[260px] rounded-[1.35rem]" aria-hidden="true" />
  if (!m.active) return null
  const pins: MapPin[] = []
  if (m.shop) pins.push({ id: 'shop', lat: m.shop.lat, lng: m.shop.lng, label: m.shop_name })
  if (m.destination)
    pins.push({
      id: 'destination',
      lat: m.destination.lat,
      lng: m.destination.lng,
      label: m.destination.label ?? 'The address',
      radiusM: m.destination.approximate ? 700 : undefined,
    })
  if (m.customer)
    pins.push({
      id: 'customer',
      lat: m.customer.lat,
      lng: m.customer.lng,
      label: 'The customer',
      stale: m.customer.stale,
      radiusM: m.customer.accuracy_m,
    })
  if (m.rider) pins.push({ id: 'rider', lat: m.rider.lat, lng: m.rider.lng, label: 'You' })
  if (pins.length === 0) return null
  const to = m.shop ?? m.destination
  const way = m.rider && to ? trip.ahead(m.rider, to) : null
  const rough = m.customer && (m.customer.accuracy_m ?? 0) >= 300
  const words = m.customer
    ? m.customer.stale
      ? `The customer shared their place ${Math.max(1, Math.round(m.customer.age_seconds / 60))} min ago.`
      : rough
        ? 'The customer is somewhere in the circle. Call when you are close.'
        : 'The customer is sharing their place with you.'
    : m.destination?.approximate
      ? 'There is no pin for this address, only the area. Call when you are close.'
      : m.shop?.approximate
        ? 'The shop has not put itself on the map yet. This is its area.'
        : null
  return (
    <div className="space-y-1.5">
      <LiveMap
        pins={pins}
        lines={way?.lines}
        mapKey={mapKey}
        label="Map of this delivery"
        size="tall"
      />
      {way && <TripAhead way={way} vehicle={trip.vehicle} />}
      {words && <p className="text-sm text-muted">{words}</p>}
    </div>
  )
}
