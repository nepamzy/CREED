'use client'
import { useState } from 'react'
import { Icon } from '@/components/ui/icons'
import { cn } from '@/components/ui/cn'
import { nearestArea } from '@/lib/nearest-area'
import { HERE } from '@/lib/places'
import { saveAddressAction } from '@/server/modules/customer/actions'
import type { Address } from '@/server/modules/customer/addresses'
import { namePlaceAction } from '@/server/modules/location/name-actions'
import type { Area } from '@/server/modules/shop/types'

/** "Deliver to where I am now": pins the phone's place and chooses it, with nothing to type. */
export function UseMyLocation({
  areas,
  addresses,
  chosen,
  onSaved,
}: {
  areas: Area[]
  addresses: Address[]
  chosen: boolean
  onSaved: (id: string, all: Address[]) => void
}) {
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const failed = (words: string) => {
    setBusy(false)
    setNote(words)
  }
  const use = () => {
    setNote('')
    if (!('geolocation' in navigator))
      return failed('This phone cannot say where it is. Add the place instead.')
    setBusy(true)
    navigator.geolocation.getCurrentPosition(
      async ({ coords }) => {
        try {
          const at = { lat: coords.latitude, lng: coords.longitude }
          const area = nearestArea(areas, at)
          if (!area) return failed('We do not deliver where you are yet.')
          const words = await namePlaceAction(at.lat, at.lng)
          const fd = new FormData()
          const old = addresses.find((a) => a.label === HERE)
          if (old) fd.set('addressId', old.id)
          fd.set('label', HERE)
          fd.set('area', area.id)
          fd.set('street', words && words.length >= 3 ? words : 'Where my phone is')
          fd.set('lat', at.lat.toFixed(6))
          fd.set('lng', at.lng.toFixed(6))
          const r = await saveAddressAction({}, fd)
          if (!r.ok || !r.id) return failed(r.error ?? 'We could not use that. Try again.')
          setBusy(false)
          onSaved(r.id, r.addresses ?? [])
        } catch {
          failed('We could not use that. Try again.')
        }
      },
      () => failed('Your phone did not give its location. Allow it for Creed, or add the place.'),
      { enableHighAccuracy: true, timeout: 12_000 },
    )
  }
  return (
    <>
      <button
        type="button"
        onClick={use}
        disabled={busy}
        aria-pressed={chosen}
        className={cn(
          'touch-target inline-flex items-center gap-2 rounded-full px-4 font-semibold',
          chosen
            ? 'bg-brand-700 text-white'
            : 'bg-card inset-ring-[1.5px] inset-ring-line-strong/60 hover:bg-surface',
        )}
      >
        <Icon name="target" size={18} /> {busy ? 'Finding you…' : 'Use my location'}
      </button>
      {note && (
        <p role="alert" className="w-full text-sm font-semibold text-danger-700">
          {note}
        </p>
      )}
    </>
  )
}
