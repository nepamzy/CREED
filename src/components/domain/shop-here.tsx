'use client'
import { useRef, useState, type MouseEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Icon } from '@/components/ui/icons'
import { nearestArea } from '@/lib/nearest-area'
import { namePlaceForShopAction } from '@/server/modules/location/name-actions'
import type { Area } from '@/server/modules/shop/types'

export type Here = { words: string; number: string | null }

/**
 * "I am there now": the phone says where it is, and the area, the address and the shop number are written in. A box somebody typed
 * in themself is left as it is.
 */
export function ShopHere({ areas, onFound }: { areas: Area[]; onFound: (here: Here) => void }) {
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const wrote = useRef(new Map<string, string>())
  const stop = (words: string) => {
    setBusy(false)
    setNote(words)
  }
  const use = (e: MouseEvent<HTMLButtonElement>) => {
    const form = e.currentTarget.form
    if (!form) return
    const write = (name: string, value: string | null) => {
      const box = form.elements.namedItem(name) as HTMLInputElement | HTMLSelectElement | null
      if (!box || !value || (box.value && box.value !== wrote.current.get(name))) return
      box.value = value
      wrote.current.set(name, value)
    }
    setNote('')
    if (!('geolocation' in navigator))
      return stop('This phone cannot say where it is. Choose your area and type the address.')
    setBusy(true)
    navigator.geolocation.getCurrentPosition(
      async ({ coords }) => {
        const at = { lat: coords.latitude, lng: coords.longitude }
        const area = nearestArea(areas, at)
        if (!area) return stop('Creed is not where you are yet. Choose your area below.')
        write('areaId', area.id)
        const place = await namePlaceForShopAction(at.lat, at.lng).catch(() => null)
        if (!place?.words) return stop('We chose your area. Now type your address.')
        write('pickup', place.words)
        write('shopAddress', place.words)
        write('shopNumber', place.number)
        onFound({ words: place.words, number: place.number })
        stop('Filled in from where you are. Check it, and add anything a rider should look for.')
      },
      () => stop('Your phone did not give its location. Allow it for Creed, or type the address.'),
      { enableHighAccuracy: true, timeout: 12_000 },
    )
  }
  return (
    <div>
      <Button type="button" variant="secondary" onClick={use} disabled={busy}>
        <Icon name="target" size={20} />
        {busy ? 'Finding you…' : 'I am there now, use this location'}
      </Button>
      <p role="status" className="mt-2 text-sm text-muted">
        {note || 'Tap this if you are at your shop now.'}
      </p>
    </div>
  )
}
