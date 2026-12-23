'use client'
import { useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import { formWaits } from '@/components/forms/use-form'
import { Icon } from '@/components/ui/icons'
import { LiveMap, type MapPin } from './live-map'

type Tracking =
  | {
      tracking: false
      reason: string
      destination?: {
        label: string | null
        lat: number | null
        lng: number | null
        approximate: boolean
      }
    }
  | {
      tracking: true
      status: string
      rider: { lat: number; lng: number; accuracy_m: number; age_seconds: number; stale: boolean }
      destination: {
        label: string | null
        lat: number | null
        lng: number | null
        approximate: boolean
      }
      arrival_detected: boolean
      estimate?: { distance: string; eta: string; note: string } | null
    }

const WHY: Record<string, string> = {
  not_in_transit: 'The map starts when your rider has your order.',
  no_active_assignment: 'No rider is carrying your order right now.',
  rider_not_sharing: 'Your rider’s phone is not showing where they are at the moment.',
  no_location_yet: 'Waiting for the first word from your rider’s phone…',
}
const ago = (s: number) => (s < 90 ? `${s} seconds` : `${Math.round(s / 60)} minutes`)

/**
 * Your rider on the map. Asks this site every ten seconds; the database only answers the person who placed the order. The moment the
 * rider is at the door the whole page is read again, so that “Pay” and the signature are there before the rider asks.
 */
export function OrderTracking({
  orderId,
  arrived,
  mapKey,
}: {
  orderId: string
  /** What the page around it already shows. */
  arrived: boolean
  mapKey?: string | null
}) {
  const router = useRouter()
  const [t, setT] = useState<Tracking | null>(null)
  const [err, setErr] = useState(false)
  useEffect(() => {
    let stop = false
    const load = async () => {
      try {
        const r = await fetch(`/api/orders/${orderId}/tracking`, { cache: 'no-store' })
        if (!r.ok) throw new Error(String(r.status))
        const next = (await r.json()) as Tracking
        if (stop) return
        setT(next)
        setErr(false)
        if (next.tracking && next.arrival_detected && !arrived && !formWaits()) router.refresh()
      } catch {
        if (!stop) setErr(true)
      }
    }
    void load()
    const id = setInterval(load, 10_000)
    return () => {
      stop = true
      clearInterval(id)
    }
  }, [orderId, arrived, router])

  const pins: MapPin[] = []
  if (t?.tracking)
    pins.push({
      id: 'rider',
      lat: t.rider.lat,
      lng: t.rider.lng,
      label: 'Your rider',
      stale: t.rider.stale,
    })
  const to = t?.destination
  if (to && to.lat != null && to.lng != null)
    pins.push({
      id: 'destination',
      lat: to.lat,
      lng: to.lng,
      label: to.label ?? 'Your address',
      // without a pin of their own only the middle of the area is known
      radiusM: to.approximate ? 700 : undefined,
    })

  return (
    <div className="space-y-3">
      {pins.length > 0 && (
        <LiveMap
          pins={pins}
          mapKey={mapKey}
          height={320}
          label="Live map with your rider and your address"
        />
      )}
      <div aria-live="polite">
        {!t ? (
          <p className="text-muted">
            {err ? 'The map does not answer right now.' : 'Opening the map…'}
          </p>
        ) : !t.tracking ? (
          <p className="text-muted">{WHY[t.reason] ?? 'The map does not answer right now.'}</p>
        ) : t.arrival_detected ? (
          <p className="text-lg font-bold text-leaf-600">Your rider is at your address.</p>
        ) : (
          <>
            {t.estimate && (
              <p className="flex items-center gap-2 text-lg font-bold">
                <Icon name="bike" size={24} className="shrink-0 text-leaf-600" />
                {t.estimate.distance}, {t.estimate.eta}
              </p>
            )}
            {t.estimate?.note && <p className="text-sm text-muted">{t.estimate.note}</p>}
            {t.rider.stale && (
              <p className="mt-1 text-sm font-semibold text-warning-700">
                Last seen {ago(t.rider.age_seconds)} ago. The network may be weak where they are.
              </p>
            )}
          </>
        )}
      </div>
    </div>
  )
}
