'use client'
import { usePathname } from 'next/navigation'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { cn } from '@/components/ui/cn'
import { Icon } from '@/components/ui/icons'
import { BrandMark } from '@/components/ui/logo'
import { Sheet } from '@/components/ui/sheet'
import { usePush } from '@/lib/use-push'

type InstallEvent = Event & {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}
export type OfferTo = 'visitor' | 'customer' | 'shop' | 'rider' | 'admin'
type Offer = 'alerts' | 'install'

const WEEK = 7 * 24 * 60 * 60 * 1000
/** Shoppers get to look around first; for a shop or a rider the alert is how they hear about work, so it comes at once. */
const WAIT: Record<OfferTo, number> = {
  visitor: 12_000,
  customer: 6_000,
  shop: 0,
  rider: 0,
  admin: 0,
}
const ALERTS: Record<Exclude<OfferTo, 'visitor'>, [title: string, text: string]> = {
  customer: ['Know when your rider is close', 'We send an alert each time your order moves.'],
  shop: ['Hear every new order', 'This phone rings when someone buys from you.'],
  rider: ['Hear about new jobs', 'This phone rings when a shop needs a rider.'],
  admin: ['Hear what needs you', 'An alert for new shops, riders and problems.'],
}

const key = (o: Offer) => `creed.offer.${o}`
const until = (o: Offer) => {
  try {
    return Number(localStorage.getItem(key(o)) ?? 0)
  } catch {
    return 0
  }
}
/** What this browser is, as one short text so React can compare it: installed, iPhone, any phone, and which offers were closed. */
function look(): string {
  const ua = navigator.userAgent
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)
  const installed =
    window.matchMedia?.('(display-mode: standalone)').matches ||
    (navigator as unknown as { standalone?: boolean }).standalone === true
  return [
    installed,
    ios,
    ios || /Android/.test(ua),
    until('alerts') > Date.now(),
    until('install') > Date.now(),
  ]
    .map(Number)
    .join('')
}
const nothing = () => () => undefined
/** Pages for looking around: the only ones where the card floats over the page. It must never lie on “Pay” or “Accept”. */
const BROWSING = /^\/((products|categories|deals|vendors(\/[^/]+)?|orders|account)\/?)?$/
/** Where a shop, a rider or the team begins the day. */
const WORK_START = /^\/(vendor|vendor\/orders|rider|admin)$/

/**
 * One small card: turn on alerts, or keep Creed on the phone like an app. Shoppers see it floating while they look around; at work,
 * and after an order, it is a part of the page. It stays away for a week once closed.
 */
export function AppOffer({
  publicKey,
  to,
  inPage = false,
}: {
  publicKey: string | null
  to: OfferTo
  /** For a page that has a place for it, such as “Your order is in”. */
  inPage?: boolean
}) {
  const path = usePathname()
  const push = usePush(publicKey)
  const here = useSyncExternalStore(nothing, look, () => '')
  const [ready, setReady] = useState(false)
  const [closed, setClosed] = useState<Offer[]>([])
  const [prompt, setPrompt] = useState<InstallEvent | null>(null)
  const [steps, setSteps] = useState(false)

  useEffect(() => {
    const t = setTimeout(() => setReady(true), inPage ? 0 : WAIT[to])
    return () => clearTimeout(t)
  }, [to, inPage])
  useEffect(() => {
    const onPrompt = (e: Event) => {
      e.preventDefault()
      setPrompt(e as InstallEvent)
    }
    const onInstalled = () => {
      setPrompt(null)
      setClosed((c) => [...c, 'install'])
    }
    window.addEventListener('beforeinstallprompt', onPrompt)
    window.addEventListener('appinstalled', onInstalled)
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt)
      window.removeEventListener('appinstalled', onInstalled)
    }
  }, [])

  const [installed, ios, phone, alertsAway, installAway] = [...here].map((c) => c === '1')
  const canAlert =
    to !== 'visitor' &&
    !alertsAway &&
    !closed.includes('alerts') &&
    (push.phase === 'off' || push.phase === 'working')
  const canInstall = !installed && !installAway && !closed.includes('install') && (phone || prompt)
  const offer: Offer | null = canAlert ? 'alerts' : canInstall ? 'install' : null
  const atWork = to === 'shop' || to === 'rider' || to === 'admin'
  const place = inPage || (atWork ? WORK_START : BROWSING).test(path)
  if (!ready || !here || !offer || !place) return null

  const close = () => {
    try {
      localStorage.setItem(key(offer), String(Date.now() + WEEK))
    } catch {
      /* private window: it comes back next time */
    }
    setClosed((c) => [...c, offer])
  }
  const install = async () => {
    if (!prompt) return setSteps(true)
    await prompt.prompt()
    const answer = await prompt.userChoice.catch(() => null)
    setPrompt(null)
    if (answer?.outcome === 'accepted') setClosed((c) => [...c, 'install'])
  }
  const [title, text] =
    offer === 'alerts' && to !== 'visitor'
      ? ALERTS[to]
      : ['Keep Creed on your phone', 'It opens like an app. Nothing to download.']

  return (
    <>
      <aside
        aria-label={title}
        data-testid="app-offer"
        className={cn(
          'app-offer rounded-[1.4rem] bg-plum-900 p-3 text-white',
          atWork || inPage
            ? 'mt-5 sm:max-w-xl'
            : 'fixed inset-x-3 bottom-[calc(4.6rem+env(safe-area-inset-bottom))] z-20 mx-auto max-w-md shadow-[var(--shadow-pop)] md:bottom-5 md:left-auto md:right-5 md:mx-0 md:w-96',
        )}
      >
        <div className="flex items-start gap-3">
          {offer === 'alerts' ? (
            <span className="grid size-11 shrink-0 place-items-center rounded-[0.9rem] bg-cuke-400 text-ink">
              <Icon name="bell" size={23} />
            </span>
          ) : (
            <BrandMark size={44} className="shrink-0" />
          )}
          <div className="min-w-0 flex-1">
            <p className="font-bold leading-snug">{title}</p>
            <p className="text-[0.92rem] leading-snug text-plum-text">{text}</p>
            {push.error && offer === 'alerts' && (
              <p role="alert" className="mt-1 text-sm font-semibold">
                {push.error}
              </p>
            )}
            <button
              type="button"
              onClick={offer === 'alerts' ? push.turnOn : install}
              disabled={push.phase === 'working'}
              data-testid={`offer-${offer}`}
              className="touch-target mt-2.5 inline-flex items-center rounded-[var(--radius-control)] bg-cuke-400 px-4 font-bold text-ink hover:bg-cuke-500 disabled:opacity-60"
            >
              {offer === 'alerts' ? 'Turn on alerts' : 'Add Creed'}
            </button>
          </div>
          <button
            type="button"
            onClick={close}
            aria-label="Not now"
            className="touch-target -mr-1 -mt-1 grid shrink-0 place-items-center rounded-full hover:bg-white/10"
          >
            <Icon name="close" size={20} />
          </button>
        </div>
      </aside>
      <Sheet open={steps} title="Keep Creed on your phone" onClose={() => setSteps(false)}>
        <ol className="list-decimal space-y-3 pl-5">
          {ios ? (
            <>
              <li>Open this page in Safari.</li>
              <li>Tap the Share button, the square with an arrow pointing up.</li>
              <li>Scroll down and tap “Add to Home Screen”, then tap “Add”.</li>
              <li>Open Creed from its new picture. There you can also turn on alerts.</li>
            </>
          ) : (
            <>
              <li>Open this page in Chrome.</li>
              <li>Tap the three dots at the top right.</li>
              <li>Tap “Add to Home screen”, then “Install”.</li>
            </>
          )}
        </ol>
      </Sheet>
    </>
  )
}
