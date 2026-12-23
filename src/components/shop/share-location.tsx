'use client'
import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Icon } from '@/components/ui/icons'
import {
  postCustomerLocationAction,
  stopCustomerLocationAction,
} from '@/server/modules/location/customer-actions'

type Phase = 'off' | 'asking' | 'on' | 'blocked' | 'failed'
const EVERY_MS = 15_000

/**
 * The customer can show the rider where they are standing, while this order is on its way. It starts only when they tap, stops when
 * they tap again, and the database forgets the place as soon as the delivery ends.
 */
export function ShareLocation({ orderId }: { orderId: string }) {
  const [phase, setPhase] = useState<Phase>('off')
  const watch = useRef<number | null>(null)
  const sent = useRef(0)
  const shared = useRef(false)

  const clear = () => {
    if (watch.current !== null) navigator.geolocation.clearWatch(watch.current)
    watch.current = null
  }
  useEffect(() => clear, [])

  const stop = () => {
    clear()
    setPhase('off')
    void stopCustomerLocationAction(orderId)
  }
  const start = () => {
    if (!('geolocation' in navigator)) return setPhase('failed')
    setPhase('asking')
    sent.current = 0
    shared.current = false
    watch.current = navigator.geolocation.watchPosition(
      async (p) => {
        if (Date.now() - sent.current < EVERY_MS) return
        sent.current = Date.now()
        const r = await postCustomerLocationAction(orderId, {
          lat: p.coords.latitude,
          lng: p.coords.longitude,
          accuracyM: p.coords.accuracy,
        }).catch(() => null)
        if (watch.current === null) return // they tapped "Stop sharing" meanwhile
        if (r?.accepted || r?.reason === 'rate_limited') {
          shared.current = true
          setPhase('on')
        } else if (r?.reason === 'no_active_delivery') {
          clear() // the delivery has ended: nobody needs to know any more
          setPhase('off')
        } else if (!shared.current) {
          clear()
          setPhase('failed')
        }
      },
      (e) => {
        // somebody who stands still gets a timeout on some phones: the rider has the place already
        if (e.code !== 1 && shared.current) return
        clear()
        setPhase(e.code === 1 ? 'blocked' : 'failed')
      },
      { enableHighAccuracy: true, maximumAge: 10_000, timeout: 30_000 },
    )
  }

  if (phase === 'on')
    return (
      <div className="flex flex-wrap items-center gap-3 rounded-2xl bg-leaf-50 px-4 py-3">
        <Icon name="target" className="text-leaf-600" />
        <p role="status" className="min-w-0 flex-1 font-semibold">
          Your rider can see where you are.
        </p>
        <Button type="button" variant="secondary" size="sm" onClick={stop}>
          Stop sharing
        </Button>
      </div>
    )
  return (
    <div>
      <Button
        type="button"
        variant="secondary"
        onClick={start}
        disabled={phase === 'asking'}
        className="w-full sm:w-auto"
      >
        <Icon name="target" size={20} />
        {phase === 'asking' ? 'Waiting for your phone…' : 'Show my rider where I am'}
      </Button>
      {phase === 'blocked' && (
        <p role="alert" className="mt-2 text-sm font-semibold text-danger-700">
          Your phone blocks the location for this site. Tap the lock next to the address, allow
          Location, then try again.
        </p>
      )}
      {phase === 'failed' && (
        <p role="alert" className="mt-2 text-sm font-semibold text-danger-700">
          Your phone could not find where you are. Go near a window and try again.
        </p>
      )}
    </div>
  )
}
