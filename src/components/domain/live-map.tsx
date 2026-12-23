'use client'
import { useEffect, useRef, useState } from 'react'
import 'leaflet/dist/leaflet.css'
import { Icon, iconPath, type IconName } from '@/components/ui/icons'
import { addTiles, TILE_CREDIT } from './map-tiles'

export type MapPin = {
  id: 'rider' | 'customer' | 'destination' | 'me' | 'shop'
  lat: number
  lng: number
  label: string
  /** Last update is old: the pin is drawn faded. */
  stale?: boolean
  /** How roughly the position is known, in metres: drawn as a circle when it is wide enough to matter. */
  radiusM?: number
}

// People are drawn above the delivery-point flag, so a rider standing at the flag is still visible.
const Z: Record<MapPin['id'], number> = {
  rider: 1000,
  customer: 900,
  me: 900,
  shop: 500,
  destination: 0,
}
const CLASS: Record<MapPin['id'], string> = {
  rider: 'creed-pin creed-pin-rider',
  customer: 'creed-pin creed-pin-customer',
  me: 'creed-pin creed-pin-customer',
  destination: 'creed-pin creed-pin-destination',
  shop: 'creed-pin creed-pin-shop',
}
const ICON: Record<MapPin['id'], IconName> = {
  rider: 'bike',
  customer: 'user',
  me: 'user',
  shop: 'store',
  destination: 'pin',
}
const pinHtml = (p: MapPin) =>
  `<span class="${CLASS[p.id]}${p.stale ? ' creed-pin-stale' : ''}"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${iconPath(ICON[p.id])}"/></svg></span>`

/**
 * Satellite map with a pin for each person or place. Pins move as the props
 * change; the view re-fits only when a pin appears or disappears, so a person who zooms in is not pulled back.
 */
export function LiveMap({
  pins,
  label,
  height = 280,
  mapKey,
}: {
  pins: MapPin[]
  label: string
  height?: number
  /** ArcGIS Location Platform API key. It is public by design: restrict it to the site's address in the ArcGIS dashboard. */
  mapKey?: string | null
}) {
  const box = useRef<HTMLDivElement>(null)
  const state = useRef<{
    map: import('leaflet').Map
    L: typeof import('leaflet')
    markers: Map<string, import('leaflet').Marker>
    circles: Map<string, import('leaflet').Circle>
    fitted: string
  } | null>(null)
  const latest = useRef(pins)
  const wrap = useRef<HTMLDivElement>(null)
  const [full, setFull] = useState(false)
  const [streets, setStreets] = useState(false)

  const sync = () => {
    const s = state.current
    if (!s) return
    const { L, map, markers, circles } = s
    const now = latest.current
    for (const [id, m] of markers)
      if (!now.some((p) => p.id === id)) {
        m.remove()
        markers.delete(id)
      }
    for (const [id, c] of circles)
      if (!now.some((p) => p.id === id && (p.radiusM ?? 0) >= 60)) {
        c.remove()
        circles.delete(id)
      }
    // A rough position is drawn as a circle, so nobody mistakes "somewhere around here" for an exact spot.
    for (const p of now) {
      if ((p.radiusM ?? 0) < 60) continue
      const c = circles.get(p.id)
      if (c) {
        c.setLatLng([p.lat, p.lng])
        c.setRadius(p.radiusM!)
      } else
        circles.set(
          p.id,
          L.circle([p.lat, p.lng], {
            radius: p.radiusM!,
            className: 'creed-accuracy',
            weight: 2,
            interactive: false,
          }).addTo(map),
        )
    }
    for (const p of now) {
      const icon = L.divIcon({
        className: '',
        html: pinHtml(p),
        iconSize: [42, 42],
        iconAnchor: [21, 21],
      })
      const m = markers.get(p.id)
      if (m) {
        m.setLatLng([p.lat, p.lng])
        m.setIcon(icon)
      } else {
        const created = L.marker([p.lat, p.lng], {
          icon,
          title: p.label,
          keyboard: false,
          zIndexOffset: Z[p.id],
        }).addTo(map)
        markers.set(p.id, created)
      }
    }
    const key = now
      .map((p) => p.id)
      .sort()
      .join(',')
    if (key !== s.fitted && now.length) {
      s.fitted = key
      if (now.length === 1) map.setView([now[0]!.lat, now[0]!.lng], 16)
      else
        map.fitBounds(L.latLngBounds(now.map((p) => [p.lat, p.lng] as [number, number])), {
          padding: [40, 40],
          maxZoom: 17,
        })
    }
  }

  useEffect(() => {
    let cancelled = false
    void (async () => {
      const L = (await import('leaflet')).default
      if (cancelled || !box.current) return
      const first = latest.current[0]
      const map = L.map(box.current, {
        center: first ? [first.lat, first.lng] : [0, 0],
        zoom: first ? 16 : 2,
        attributionControl: false,
      })
      addTiles(L, map, mapKey, () => !cancelled && setStreets(true))
      state.current = { map, L, markers: new Map(), circles: new Map(), fitted: '' }
      sync()
    })()
    return () => {
      cancelled = true
      state.current?.map.remove()
      state.current = null
    }
  }, [mapKey])

  useEffect(() => {
    latest.current = pins
    sync()
  })

  // Expanded view: the map fills the whole screen (plain page layout: the browser full-screen mode left a blank map on phones), and the map is
  // told its new size.
  const resize = () => {
    for (const ms of [60, 250, 700])
      window.setTimeout(() => state.current?.map.invalidateSize(), ms)
  }
  useEffect(() => {
    resize()
    const onResize = () => resize()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFull(false)
    }
    window.addEventListener('resize', onResize)
    window.addEventListener('orientationchange', onResize)
    document.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('resize', onResize)
      window.removeEventListener('orientationchange', onResize)
      document.removeEventListener('keydown', onKey)
    }
  }, [full])
  const toggle = () => setFull((f) => !f)

  return (
    <div
      ref={wrap}
      className={full ? 'fixed inset-0 z-[3000] flex flex-col bg-plum-950' : 'relative isolate'}
    >
      <button
        type="button"
        onClick={toggle}
        aria-label={full ? 'Close the full-screen map' : 'Expand the map to fill the screen'}
        className="touch-target absolute right-2 top-2 z-[1000] inline-flex items-center gap-1.5 rounded-full bg-white px-4 py-2 text-sm font-bold shadow-[var(--shadow-pop)]"
      >
        <Icon name={full ? 'close' : 'map'} size={18} /> {full ? 'Close map' : 'Bigger map'}
      </button>
      {/* The map element's class name must never change after the map starts: React would overwrite the classes Leaflet put
          on it and the map would turn into a blank blue box. Only the style changes when the map is expanded. */}
      <div
        ref={box}
        role="region"
        aria-label={label}
        style={{
          height: full ? '100dvh' : height,
          borderRadius: full ? 0 : 'var(--radius-card)',
          flex: full ? '1 1 0%' : undefined,
        }}
        className="creed-map w-full overflow-hidden border border-line bg-plum-950"
      />
      {!full && (
        <p className="mt-1 text-xs text-muted">
          {streets ? TILE_CREDIT.streets : TILE_CREDIT.satellite}
        </p>
      )}
    </div>
  )
}
