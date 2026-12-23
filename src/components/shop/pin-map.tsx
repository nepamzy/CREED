'use client'
import { useEffect, useRef, useState } from 'react'
import 'leaflet/dist/leaflet.css'
import { addTiles, TILE_CREDIT } from '@/components/domain/map-tiles'
import { Icon } from '@/components/ui/icons'

export type Point = { lat: number; lng: number }

/** Move the map until the pin stands on the right building. The pin stays in the middle, so it works with one thumb. */
export function PinMap({
  start,
  onMove,
  mapKey,
  place = 'your house',
}: {
  /** Where the map opens. A new object moves the map there. */
  start: Point
  onMove: (p: Point) => void
  mapKey?: string | null
  /** what the pin should stand on */
  place?: string
}) {
  const box = useRef<HTMLDivElement>(null)
  const map = useRef<import('leaflet').Map | null>(null)
  const moved = useRef(onMove)
  const at = useRef(start)
  const [streets, setStreets] = useState(false)
  useEffect(() => {
    moved.current = onMove
  })
  useEffect(() => {
    let gone = false
    void (async () => {
      const L = (await import('leaflet')).default
      if (gone || !box.current) return
      const m = L.map(box.current, {
        center: [at.current.lat, at.current.lng],
        zoom: 16,
        attributionControl: false,
      })
      addTiles(L, m, mapKey, () => !gone && setStreets(true))
      m.on('moveend', () => {
        const c = m.getCenter()
        moved.current({ lat: c.lat, lng: c.lng })
      })
      map.current = m
    })()
    return () => {
      gone = true
      map.current?.remove()
      map.current = null
    }
  }, [mapKey])
  useEffect(() => {
    at.current = start
    map.current?.setView([start.lat, start.lng], 17)
  }, [start])
  return (
    <div>
      <div className="relative">
        <div
          ref={box}
          role="application"
          aria-label={`Map. Move it until the pin stands on ${place}.`}
          className="h-72 w-full overflow-hidden rounded-[var(--radius-card)] bg-plum-950"
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute left-1/2 top-1/2 z-[500] -translate-x-1/2 -translate-y-full text-brand-600 drop-shadow-[0_3px_4px_rgb(0_0_0/0.5)]"
        >
          <svg width="44" height="52" viewBox="0 0 44 52">
            <path
              d="M22 51C16 42 5 31 5 19a17 17 0 1 1 34 0c0 12-11 23-17 32Z"
              fill="currentColor"
              stroke="#fff"
              strokeWidth="2.5"
            />
            <circle cx="22" cy="19" r="6.5" fill="#fff" />
          </svg>
        </span>
      </div>
      <p className="mt-1.5 flex items-start gap-1.5 text-sm text-muted">
        <Icon name="pin" size={16} className="mt-0.5 shrink-0" />
        <span>
          Move the map until the pin stands on {place}.{' '}
          {streets ? TILE_CREDIT.streets : TILE_CREDIT.satellite}
        </span>
      </p>
    </div>
  )
}
