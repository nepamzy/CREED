'use client'
import { useEffect, useRef, useState } from 'react'
import { Icon, type IconName } from '@/components/ui/icons'
import { distance } from '@/lib/shop-text'
import { ahead, minutes, type Ahead, type TripTimes, type Ways } from '@/lib/way'

type Point = { lat: number; lng: number }
type Way = { made: number | null; vehicle: string | null; ways?: Ways | null }

/** Where this phone is, if the person lets it say. `at` is for a timer that must not start again at every step. */
export function useHere() {
  const at = useRef<Point | null>(null)
  const [here, setHere] = useState<Point | null>(null)
  useEffect(() => {
    if (!('geolocation' in navigator)) return
    const watch = navigator.geolocation.watchPosition(
      ({ coords }) => {
        at.current = { lat: coords.latitude, lng: coords.longitude }
        setHere(at.current)
      },
      () => undefined,
      { enableHighAccuracy: true, maximumAge: 10_000 },
    )
    return () => navigator.geolocation.clearWatch(watch)
  }, [])
  return { here, at }
}

/** Sent with a map question, so that the road starts where the phone is. */
export const hereHeader = (p: Point | null): Record<string, string> | undefined =>
  p ? { 'x-at': `${p.lat},${p.lng}` } : undefined

/** Reads a map from this site and remembers the road, which the server sends only once. */
export function useTrip() {
  const kept = useRef<Way | null>(null)
  const [way, setWay] = useState<Way | null>(null)
  return {
    /** False until the first answer of the server is here. */
    ready: way !== null,
    vehicle: way?.vehicle ?? null,
    async read<T>(url: string, headers?: Record<string, string>): Promise<T> {
      const known = kept.current?.made ? `?way=${kept.current.made}` : ''
      const r = await fetch(url + known, { cache: 'no-store', headers })
      if (!r.ok) throw new Error(String(r.status))
      const { way: next, ...rest } = (await r.json()) as T & { way?: Way | null }
      if (next) {
        kept.current = 'ways' in next ? next : { ...next, ways: kept.current?.ways }
        setWay(kept.current)
      }
      return rest as T
    },
    ahead: (from: Point, to: Point): Ahead => ahead(way?.ways ?? null, from, to, way?.vehicle),
  }
}

const HOW: { by: keyof TripTimes; name: string; icon: IconName }[] = [
  { by: 'foot', name: 'On foot', icon: 'walk' },
  { by: 'bike', name: 'By bike', icon: 'bike' },
  { by: 'car', name: 'By car', icon: 'car' },
]
const riding = (vehicle: string | null): keyof TripTimes =>
  vehicle === 'on_foot' ? 'foot' : vehicle === 'car' || vehicle === 'van' ? 'car' : 'bike'

/** How far it still is, and how long that takes on foot, by bike and by car. The rider's own way of travelling stands out. */
export function TripAhead({ way, vehicle }: { way: Ahead; vehicle: string | null }) {
  const own = riding(vehicle)
  return (
    <div className="space-y-2">
      <p className="text-lg font-bold">
        {distance(way.metres)} to go, about {minutes(way.times[own])}
      </p>
      <ul className="grid grid-cols-3 gap-2">
        {HOW.map(({ by, name, icon }) => (
          <li
            key={by}
            className={`rounded-2xl px-3 py-2 ${by === own ? 'bg-cuke-400 text-ink' : 'bg-brand-50'}`}
          >
            <span className="flex items-center gap-1.5 text-sm">
              <Icon name={icon} size={18} className="shrink-0" /> {name}
            </span>
            <b className="nums block">{minutes(way.times[by])}</b>
          </li>
        ))}
      </ul>
      {way.others.map((o, i) => (
        <p key={i} className="text-sm">
          Another way, the white line: {distance(o.metres)}, about {minutes(o.times[own])}.
        </p>
      ))}
      <p className="text-sm text-muted">
        {way.known
          ? 'The green line is the fastest way. Traffic can change the times.'
          : 'This is our best guess from the straight line. Traffic can change it.'}
      </p>
    </div>
  )
}
