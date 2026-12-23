'use client'
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Icon } from '@/components/ui/icons'
import { Switch } from '@/components/ui/switch'
import { readMuted, subscribeMuted, writeMuted } from '@/lib/sound-pref'
import { pushWords, usePush } from '@/lib/use-push'

type InstallEvent = Event & {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}
type Perm = 'granted' | 'prompt' | 'denied' | 'unknown'

const standalone = () =>
  window.matchMedia?.('(display-mode: standalone)').matches ||
  (navigator as unknown as { standalone?: boolean }).standalone === true

/** One place for alerts, the app and location: the same three things for riders, shops and customers. */
export function PhoneSettings({ publicKey }: { publicKey: string | null }) {
  const push = usePush(publicKey)
  const wasInstalled = useSyncExternalStore(
    () => () => undefined,
    () => standalone(),
    () => false,
  )
  const muted = useSyncExternalStore(subscribeMuted, readMuted, () => false)
  const [justInstalled, setInstalled] = useState(false)
  const installed = wasInstalled || justInstalled
  const [prompt, setPrompt] = useState<InstallEvent | null>(null)
  const [perm, setPerm] = useState<Perm>('unknown')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')

  useEffect(() => {
    const onPrompt = (e: Event) => {
      e.preventDefault()
      setPrompt(e as InstallEvent)
    }
    window.addEventListener('beforeinstallprompt', onPrompt)
    window.addEventListener('appinstalled', () => setInstalled(true))
    let status: PermissionStatus | null = null
    void (async () => {
      try {
        status = (await navigator.permissions?.query({ name: 'geolocation' })) ?? null
        if (status) {
          setPerm(status.state as Perm)
          status.onchange = () => status && setPerm(status.state as Perm)
        }
      } catch {
        /* no permissions API: the button just stays */
      }
    })()
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt)
      if (status) status.onchange = null
    }
  }, [])

  const install = useCallback(async () => {
    if (!prompt) {
      setMsg(
        'In your browser menu choose “Add to Home screen” (on iPhone: Share, then “Add to Home Screen”).',
      )
      return
    }
    await prompt.prompt()
    const c = await prompt.userChoice.catch(() => null)
    if (c?.outcome === 'accepted') setInstalled(true)
    setPrompt(null)
  }, [prompt])

  const askLocation = () => {
    setMsg('')
    if (!('geolocation' in navigator)) {
      setMsg('This browser cannot give a location.')
      return
    }
    setBusy(true)
    navigator.geolocation.getCurrentPosition(
      () => {
        setPerm('granted')
        setBusy(false)
      },
      (err) => {
        setPerm(err.code === 1 ? 'denied' : 'prompt')
        setBusy(false)
        // an installed app on some phones cannot show the question: the website in the browser can
        if (err.code === 1 && installed)
          setMsg(
            'The app could not ask for your location. Open the website in your browser to allow it.',
          )
      },
      { enableHighAccuracy: true, timeout: 20_000, maximumAge: 0 },
    )
  }
  const openWeb = () => window.open(`${window.location.origin}/account/phone`, '_blank', 'noopener')

  return (
    <div className="space-y-5">
      <Card className="space-y-2">
        <h2 className="text-lg font-bold">Alerts on this phone</h2>
        <p className="text-muted">Get a buzz when an order moves, even when Creed is closed.</p>
        {push.phase === 'on' ? (
          <Button type="button" variant="secondary" onClick={push.turnOff}>
            Turn off alerts
          </Button>
        ) : push.phase === 'unsupported' || push.phase === 'blocked' ? (
          <p role="status" className="font-semibold">
            {pushWords(push.phase)}
          </p>
        ) : (
          <Button type="button" onClick={push.turnOn} disabled={push.phase === 'working'}>
            Turn on alerts
          </Button>
        )}
        {push.error && (
          <p role="alert" className="text-sm text-danger-700">
            {push.error}
          </p>
        )}
        <Switch
          label="Sound while Creed is open"
          hint="A short sound when a new message comes in."
          checked={!muted}
          onChange={(e) => writeMuted(!e.target.checked)}
          className="border-t border-line pt-3"
        />
      </Card>
      <Card className="space-y-2">
        <h2 className="text-lg font-bold">Creed on your home screen</h2>
        {installed ? (
          <p className="flex items-center gap-2 font-semibold text-leaf-600">
            <Icon name="check-circle" size={20} /> It is on this phone.
          </p>
        ) : (
          <>
            <p className="text-muted">Opens like any other app. It takes almost no space.</p>
            <Button type="button" onClick={install}>
              Add Creed to my phone
            </Button>
          </>
        )}
      </Card>
      <Card className="space-y-2">
        <h2 className="text-lg font-bold">Location</h2>
        <p className="text-muted">
          Riders are on the map while they bring an order. Customers use it to put their house on
          the map.
        </p>
        {perm === 'granted' ? (
          <p className="flex items-center gap-2 font-semibold text-leaf-600">
            <Icon name="check-circle" size={20} /> Your location is allowed.
          </p>
        ) : (
          <Button type="button" onClick={askLocation} disabled={busy}>
            <Icon name="target" size={20} />
            {busy ? 'Waiting for your phone…' : 'Allow my location'}
          </Button>
        )}
        {perm === 'denied' && (
          <p className="rounded-[var(--radius-control)] bg-warning-50 px-3 py-2 text-sm text-warning-700">
            Location is blocked. Tap the lock or settings icon next to the address bar, choose Site
            settings, set Location to Allow, then tap the button again.
          </p>
        )}
        {installed && perm !== 'granted' && (
          <Button type="button" variant="secondary" onClick={openWeb}>
            Open the website in my browser
          </Button>
        )}
        {msg && (
          <p role="status" className="text-sm">
            {msg}
          </p>
        )}
      </Card>
    </div>
  )
}
