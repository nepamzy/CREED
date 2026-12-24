'use client'
import { useRef, useState } from 'react'
import { namePlaceAction } from '@/server/modules/location/name-actions'
import { nearestArea } from '@/lib/nearest-area'
import type { Area } from '@/server/modules/shop/types'
import type { Point } from './pin-map'

/**
 * After somebody allows their location: chooses the area they stand in and writes the street into the box, when the box is empty.
 * `found` keeps the pin while the area changes under it.
 */
export function useFoundPlace(
  areas: Area[],
  setArea: (id: string) => void,
  /** an area that was saved or picked by hand stays: the save says so if the pin is far from it */
  keep: boolean,
) {
  const box = useRef<HTMLInputElement>(null)
  const [found, setFound] = useState<Point | null>(null)
  const [filled, setFilled] = useState('')
  const onFound = (at: Point) => {
    setFound(at)
    const near = nearestArea(areas, at)
    if (near && !keep) setArea(near.id)
    void namePlaceAction(at.lat, at.lng).then((words) => {
      const el = box.current
      if (words && el && (!el.value.trim() || el.value === filled)) {
        el.value = words
        setFilled(words)
      }
    })
  }
  return { box, found, onFound, forget: () => setFound(null) }
}
