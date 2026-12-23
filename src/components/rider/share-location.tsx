'use client'
import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/components/ui/cn'
import { Icon } from '@/components/ui/icons'
import { lagosTime } from '@/lib/time'
import { checkFix } from '@/server/modules/location/geo'
import { postLocationAction } from '@/server/modules/riders/actions'

type Live = 'starting' | 'on' | 'denied' | 'unsupported' | 'paused'

/**
 * While the rider has a delivery, their phone says where they are, so the customer can watch them come. It runs nowhere else and
 * stops with the last delivery. The position goes to our own server, which checks every rule again.
 */
export function ShareLocation({
  minIntervalSeconds,
  maxAccuracyM,
  maxAgeSeconds,
}: {
  minIntervalSeconds: number
  maxAccuracyM: number
  maxAgeSeconds: number
}) {
  const [live, setLive] = useState<Live>('starting')
  const [last, setLast] = useState<string | null>(null)
  const [weak, setWeak] = useState(false)
  const [round, setRound] = useState(0)
  const lastSent = useRef(0)
  const wakeLock = useRef<{ release: () => Promise<void> } | null>(null)

  useEffect(() => {
    if (!('geolocation' in navigator)) {
      queueMicrotask(() => setLive('unsupported'))
      return
    }
    let cancelled = false
    let watchId: number | null = null
    let restart: ReturnType<typeof setTimeout> | null = null
    let lastPositionAt = 0
    const onPosition = async (pos: GeolocationPosition) => {
      lastPositionAt = Date.now()
      const now = Date.now()
      if (now - lastSent.current < minIntervalSeconds * 1000) return
      const fix = {
        lat: pos.coords.latitude,
        lng: pos.coords.longitude,
        accuracyM: pos.coords.accuracy,
        observedAtMs: pos.timestamp,
      }
      if (!checkFix(fix, now, { maxAccuracyM, maxAgeSeconds }).ok) {
        setWeak(true)
        return
      }
      lastSent.current = now
      const r = await postLocationAction(fix).catch(() => null) // null: the network is gone
      if (cancelled) return
      // "rate_limited": Creed has a position from a moment ago, for example from the page before this one
      if (r?.accepted || r?.reason === 'rate_limited') {
        setLive('on')
        setWeak(false)
        setLast(lagosTime(new Date()))
      } else if (r?.reason === 'tracking_not_active') setLive('paused')
      else {
        setWeak(true)
        lastSent.current = now - (minIntervalSeconds - 5) * 1000 // tries again after 5 seconds, not after the usual time
      }
    }
    const start = () => {
      // one reading straight away: some phones send nothing from a watch until the rider moves
      navigator.geolocation.getCurrentPosition(onPosition, () => undefined, {
        enableHighAccuracy: true,
        maximumAge: 10_000,
        timeout: 15_000,
      })
      watchId = navigator.geolocation.watchPosition(
        onPosition,
        (err) => {
          if (err.code === 1) {
            setLive('denied')
            return
          }
          const errAt = Date.now()
          setWeak(true)
          // A timeout (3) is normal when the phone has not moved; "unavailable" (2) is often momentary. If nothing comes
          // shortly after either, a fresh watch is started so the updates keep flowing.
          if (restart) clearTimeout(restart)
          restart = setTimeout(
            () => {
              if (cancelled || lastPositionAt > errAt) return
              if (watchId !== null) navigator.geolocation.clearWatch(watchId)
              start()
            },
            err.code === 3 ? 1000 : 4000,
          )
        },
        { enableHighAccuracy: true, maximumAge: 10_000, timeout: 30_000 },
      )
    }
    start()
    const wl = (
      navigator as Navigator & {
        wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> }
      }
    ).wakeLock
    const acquire = () =>
      wl
        ?.request('screen')
        .then((l) => (wakeLock.current = l))
        .catch(() => undefined)
    void acquire()
    const onVisible = () => document.visibilityState === 'visible' && void acquire()
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      cancelled = true
      if (restart) clearTimeout(restart)
      if (watchId !== null) navigator.geolocation.clearWatch(watchId)
      document.removeEventListener('visibilitychange', onVisible)
      void wakeLock.current?.release().catch(() => undefined)
    }
  }, [minIntervalSeconds, maxAccuracyM, maxAgeSeconds, round])

  if (live === 'denied' || live === 'unsupported')
    return (
      <div role="alert" className="rounded-[1.35rem] bg-danger-50 p-4 text-danger-800 sm:p-5">
        <p className="font-bold">
          {live === 'denied'
            ? 'Your location is switched off'
            : 'This phone cannot show where you are'}
        </p>
        <p className="mt-1">
          {live === 'denied'
            ? 'The customer cannot see you coming. Tap the lock next to the web address, open Site settings, set Location to Allow, then try again.'
            : 'Use another browser, for example Chrome, or call the customer when you are close.'}
        </p>
        {live === 'denied' && (
          <Button
            type="button"
            variant="secondary"
            className="mt-3"
            onClick={() => {
              setLive('starting')
              setRound((n) => n + 1)
            }}
          >
            <Icon name="target" size={20} /> Try again
          </Button>
        )}
      </div>
    )
  return (
    <p
      role="status"
      className="flex items-start gap-3 rounded-[1.35rem] border border-line bg-card px-4 py-3"
    >
      <span
        aria-hidden="true"
        className={cn(
          'mt-1.5 size-3 shrink-0 rounded-full',
          live === 'on' ? 'bg-leaf-600' : 'bg-star',
        )}
      />
      <span>
        <b className="block">
          {live === 'on'
            ? 'You are on the map'
            : live === 'paused'
              ? 'You are not on the map now'
              : 'Finding where you are…'}
        </b>
        {/* always as high as its longest text, or everything below jumps when the first position comes */}
        <span className="block min-h-[2lh] text-sm text-muted sm:min-h-0">
          {live === 'on'
            ? `Seen at ${last}. Keep Creed open while you ride.`
            : weak
              ? 'The signal is weak here. It gets better outside.'
              : 'Shops and customers see you only while you have their delivery.'}
        </span>
      </span>
    </p>
  )
}
