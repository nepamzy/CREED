'use client'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Icon } from '@/components/ui/icons'
import { PinMap, type Point } from './pin-map'

const kaduna: Point = { lat: 10.5222, lng: 7.4383 }

/** Puts a pin on the map, from where the person stands or by moving the map. The form gets it as `lat` and `lng`. */
export function PinPicker({
  saved,
  around,
  place,
  title,
  hint,
  mapKey,
  onFound,
  thereLabel = 'I am there now',
}: {
  thereLabel?: string
  saved: Point | null
  /** where the map opens when there is no pin yet; without it the map button waits */
  around: Point | null
  /** what the pin stands on, like "your house" */
  place: string
  title: string
  hint: string
  mapKey?: string | null
  /** told where the person stands, to fill in the rest of the address */
  onFound?: (at: Point) => void
}) {
  const [pin, setPin] = useState(saved)
  const [open, setOpen] = useState(false)
  const [start, setStart] = useState<Point>(saved ?? around ?? kaduna)
  const [note, setNote] = useState('')
  const show = (p: Point) => {
    setPin(p)
    setStart(p)
    setOpen(true)
  }
  const locate = () => {
    setNote('Finding you…')
    navigator.geolocation?.getCurrentPosition(
      ({ coords }) => {
        setNote('')
        const at = { lat: coords.latitude, lng: coords.longitude }
        show(at)
        onFound?.(at)
      },
      () => setNote(`We could not find you. You can still move the map to ${place}.`),
      { enableHighAccuracy: true, timeout: 12_000 },
    )
  }
  return (
    <div>
      {pin && (
        <>
          <input type="hidden" name="lat" value={pin.lat.toFixed(6)} />
          <input type="hidden" name="lng" value={pin.lng.toFixed(6)} />
        </>
      )}
      <p className="font-semibold">{title}</p>
      <p className="mb-2.5 text-sm text-muted">{hint}</p>
      {open && <PinMap start={start} onMove={setPin} mapKey={mapKey} place={place} />}
      <div className="mt-2 flex flex-wrap gap-2">
        <Button type="button" variant="secondary" size="sm" onClick={locate}>
          <Icon name="pin" size={18} /> {thereLabel}
        </Button>
        {!open && (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => show(pin ?? around ?? kaduna)}
            disabled={!pin && !around}
          >
            <Icon name="map" size={18} /> {pin ? 'Change the pin' : 'Show me the map'}
          </Button>
        )}
        {pin && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              setPin(null)
              setOpen(false)
            }}
          >
            Remove the pin
          </Button>
        )}
      </div>
      {note && (
        <p role="status" className="mt-2 text-sm text-muted">
          {note}
        </p>
      )}
      {pin && !open && (
        <p className="mt-2 flex items-center gap-1.5 text-sm font-semibold text-leaf-600">
          <Icon name="check" size={18} /> The pin is on the map
        </p>
      )}
    </div>
  )
}
