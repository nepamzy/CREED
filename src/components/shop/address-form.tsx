'use client'
import { useActionState, useEffect, useRef, useState } from 'react'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Checkbox, Input, Select } from '@/components/ui/fields'
import { Icon } from '@/components/ui/icons'
import { showPhone } from '@/lib/phone'
import {
  areaSpotsAction,
  saveAddressAction,
  type AddressState,
  type Spot,
} from '@/server/modules/customer/actions'
import type { Address } from '@/server/modules/customer/addresses'
import type { Area } from '@/server/modules/shop/types'
import { PinMap, type Point } from './pin-map'

const kaduna: Point = { lat: 10.5222, lng: 7.4383 }

/** Where a rider brings the order. An area and a street are enough; the rest helps the rider find the door. */
export function AddressForm({
  areas,
  address,
  areaId,
  mapKey,
  submitLabel = 'Save address',
  onSaved,
}: {
  areas: Area[]
  address?: Address
  /** The area to start with for a new address. */
  areaId?: string | null
  mapKey?: string | null
  submitLabel?: string
  onSaved?: (id: string, all: Address[]) => void
}) {
  const [state, action, pending] = useActionState(saveAddressAction, {} as AddressState)
  const [area, setArea] = useState(address?.area_id ?? areaId ?? '')
  const [spots, setSpots] = useState<{ area: string; list: Spot[] }>({ area: '', list: [] })
  const [other, setOther] = useState(Boolean(address?.receiver_name || address?.receiver_phone))
  const [pin, setPin] = useState<Point | null>(
    address?.lat != null && address.lng != null ? { lat: address.lat, lng: address.lng } : null,
  )
  const [open, setOpen] = useState(false)
  const [start, setStart] = useState<Point>(pin ?? kaduna)
  const [note, setNote] = useState('')
  const here = areas.find((a) => a.id === area)
  const zones = [...new Set(areas.map((a) => a.zone))]

  // tell the page once for every address that was saved
  const told = useRef<AddressState | null>(null)
  useEffect(() => {
    if (!state.ok || !state.id || told.current === state) return
    told.current = state
    onSaved?.(state.id, state.addresses ?? [])
  }, [state, onSaved])

  // places the riders already know, when the area has any
  const known = here && here.spots > 0
  useEffect(() => {
    if (!known || spots.area === area) return
    let gone = false
    void areaSpotsAction(area).then((list) => !gone && setSpots({ area, list }))
    return () => {
      gone = true
    }
  }, [area, known, spots.area])

  const showMap = () => {
    setStart(pin ?? (here ? { lat: here.lat, lng: here.lng } : kaduna))
    if (!pin && here) setPin({ lat: here.lat, lng: here.lng })
    setOpen(true)
  }
  const locate = () => {
    setNote('Finding you…')
    navigator.geolocation?.getCurrentPosition(
      ({ coords }) => {
        const p = { lat: coords.latitude, lng: coords.longitude }
        setNote('')
        setPin(p)
        setStart(p)
        setOpen(true)
      },
      () => setNote('We could not find you. You can still move the map to your house.'),
      { enableHighAccuracy: true, timeout: 12_000 },
    )
  }
  return (
    <form action={action} className="space-y-5">
      {address && <input type="hidden" name="addressId" value={address.id} />}
      {pin && (
        <>
          <input type="hidden" name="lat" value={pin.lat.toFixed(6)} />
          <input type="hidden" name="lng" value={pin.lng.toFixed(6)} />
        </>
      )}
      <Select
        label="Area"
        name="area"
        required
        value={area}
        onChange={(e) => {
          setArea(e.target.value)
          setPin(null)
          setOpen(false)
        }}
      >
        <option value="" disabled>
          Choose your area
        </option>
        {zones.map((z) => (
          <optgroup key={z} label={z}>
            {areas
              .filter((a) => a.zone === z)
              .map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
          </optgroup>
        ))}
      </Select>
      {known && spots.area === area && spots.list.length > 0 && (
        <Select
          label="Is it one of these places?"
          name="spot"
          defaultValue={address?.area_id === area ? (address.spot_id ?? '') : ''}
        >
          <option value="">No, I will describe it</option>
          {spots.list.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label}
            </option>
          ))}
        </Select>
      )}
      <Input
        label="Street, house number or building"
        name="street"
        required
        minLength={3}
        maxLength={160}
        autoComplete="street-address"
        defaultValue={address?.street ?? ''}
        placeholder="14 Sardauna Crescent, blue gate"
      />
      <Input
        label="Landmark (optional)"
        name="landmark"
        maxLength={160}
        defaultValue={address?.landmark ?? ''}
        placeholder="Behind the filling station"
      />
      <div>
        <p className="font-semibold">Pin on the map (optional)</p>
        <p className="mb-2.5 text-sm text-muted">
          Riders find a pinned house much faster. Only your rider sees it.
        </p>
        {open && <PinMap start={start} onMove={setPin} mapKey={mapKey} />}
        <div className="mt-2 flex flex-wrap gap-2">
          <Button type="button" variant="secondary" size="sm" onClick={locate}>
            <Icon name="pin" size={18} /> I am there now
          </Button>
          {!open && (
            <Button type="button" variant="secondary" size="sm" onClick={showMap} disabled={!area}>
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
            <Icon name="check" size={18} /> Your house is pinned.
          </p>
        )}
      </div>
      <div className="space-y-4">
        <Checkbox
          label="Someone else will receive it"
          checked={other}
          onChange={(e) => setOther(e.target.checked)}
        />
        {other && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Input
              label="Their name"
              name="receiverName"
              maxLength={80}
              defaultValue={address?.receiver_name ?? ''}
            />
            <Input
              label="Their phone number"
              name="receiverPhone"
              type="tel"
              inputMode="tel"
              maxLength={20}
              defaultValue={address?.receiver_phone ? showPhone(address.receiver_phone) : ''}
              placeholder="0803 123 4567"
            />
          </div>
        )}
      </div>
      <Input
        label="Name for this address"
        name="label"
        required
        minLength={2}
        maxLength={40}
        defaultValue={address?.label ?? 'Home'}
      />
      {address && !address.is_default && (
        <Checkbox label="Use this address first" name="default" />
      )}
      {state.error && <Alert tone="danger">{state.error}</Alert>}
      <Button type="submit" size="lg" disabled={pending} className="w-full">
        {pending ? 'Saving…' : submitLabel}
      </Button>
    </form>
  )
}
