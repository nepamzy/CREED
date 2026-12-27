'use client'
import { useEffect, useRef, useState } from 'react'
import { AreaSelect } from '@/components/domain/area-select'
import { useForm } from '@/components/forms/use-form'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Chip, ChoiceGroup } from '@/components/ui/choice'
import { imThere } from '@/lib/places'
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
import { PinPicker } from './pin-picker'
import { useFoundPlace } from './use-found-place'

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
  const { state, pending, form } = useForm<AddressState>(saveAddressAction, {})
  const [area, setArea] = useState(address?.area_id ?? areaId ?? '')
  const [spots, setSpots] = useState<{ area: string; list: Spot[] }>({ area: '', list: [] })
  const [kind, setKind] = useState(() =>
    !address ? 'Home' : ['Home', 'Office'].includes(address.label) ? address.label : 'Other',
  )
  const [spot, setSpot] = useState(address?.spot_id ?? '')
  const [other, setOther] = useState(Boolean(address?.receiver_name || address?.receiver_phone))
  const here = areas.find((a) => a.id === area)
  const [picked, setPicked] = useState(Boolean(address))
  const { box, found, onFound, forget } = useFoundPlace(
    areas,
    (id) => {
      setArea(id)
      setSpot('')
    },
    picked,
  )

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
  const choices = known && spots.area === area ? spots.list : []
  /** With a place that is known, the rider needs no street, no landmark and no pin. */
  const place = choices.find((s) => s.id === spot)

  return (
    <form {...form} className="space-y-5">
      {address && <input type="hidden" name="addressId" value={address.id} />}
      <ChoiceGroup legend="Which place is this?">
        <div className="flex flex-wrap gap-2">
          {['Home', 'Office', 'Other'].map((k) => (
            <Chip key={k} type="radio" name="kind" checked={kind === k} onChange={() => setKind(k)}>
              {k === 'Other' ? 'Another place' : k}
            </Chip>
          ))}
        </div>
      </ChoiceGroup>
      {kind === 'Other' ? (
        <Input
          label="Name for this address"
          name="label"
          required
          minLength={2}
          maxLength={40}
          defaultValue={address && !['Home', 'Office'].includes(address.label) ? address.label : ''}
          placeholder="My shop, Mum’s house"
        />
      ) : (
        <input type="hidden" name="label" value={kind} />
      )}
      <AreaSelect
        areas={areas}
        name="area"
        required
        value={area}
        onChange={(e) => {
          setArea(e.target.value)
          setSpot('')
          setPicked(true)
          forget()
        }}
      />
      {choices.length > 0 && (
        <Select
          label="Is it one of these places?"
          hint={place?.instructions ?? undefined}
          name="spot"
          value={place ? spot : ''}
          onChange={(e) => setSpot(e.target.value)}
        >
          <option value="">No, I will describe it</option>
          {choices.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label}
            </option>
          ))}
        </Select>
      )}
      <Input
        label={place ? 'Room, floor or block (optional)' : 'Street, house number or building'}
        ref={box}
        name="street"
        required={!place}
        minLength={place ? undefined : 3}
        maxLength={160}
        autoComplete={place ? 'off' : 'street-address'}
        defaultValue={address && address.street !== address.spot ? address.street : ''}
        placeholder={place ? 'Room 12, first floor' : '14 Sardauna Crescent, blue gate'}
      />
      {!place && (
        <>
          <Input
            label="Landmark (optional)"
            name="landmark"
            maxLength={120}
            defaultValue={address?.landmark ?? ''}
            placeholder="Behind the filling station"
          />
          <PinPicker
            key={area}
            saved={
              found ??
              (address?.area_id === area && address.lat != null && address.lng != null
                ? { lat: address.lat, lng: address.lng }
                : null)
            }
            onFound={onFound}
            around={here ? { lat: here.lat, lng: here.lng } : null}
            place="your house"
            title="Pin on the map"
            thereLabel={imThere(kind)}
            hint="Riders find a pinned house much faster. Only your rider sees it."
            mapKey={mapKey}
          />
        </>
      )}
      <div className="space-y-4">
        <Checkbox
          label="Someone else will receive it"
          checked={other}
          onChange={(e) => setOther(e.target.checked)}
        />
        {other && (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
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
      {address && !address.is_default && <Checkbox label="Use this address first" name="default" />}
      {state.error && <Alert tone="danger">{state.error}</Alert>}
      <Button type="submit" size="lg" disabled={pending} className="w-full">
        {pending ? 'Saving…' : submitLabel}
      </Button>
    </form>
  )
}
