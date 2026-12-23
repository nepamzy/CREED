'use client'
import { usePathname } from 'next/navigation'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { cn } from '@/components/ui/cn'
import { Icon } from '@/components/ui/icons'
import { BrandMark } from '@/components/ui/logo'
import { Sheet } from '@/components/ui/sheet'
import { canStill, INSTALL_KEY, OFFER_KEY } from '@/lib/this-phone'
import { usePush } from '@/lib/use-push'

type InstallEvent = Event & {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}
export type OfferTo = 'visitor' | 'customer' | 'shop' | 'rider' | 'admin'
type Offer = keyof typeof OFFER_KEY

const WEEK = 7 * 24 * 60 * 60 * 1000
/** Shoppers get to look around first. */
const WAIT = { visitor: 12_000, customer: 6_000 }
const ALERTS: Record<Exclude<OfferTo, 'visitor'>, [title: string, text: string]> = {
  customer: ['Know when your rider is close', 'We send an alert each time your order moves.'],
  shop: ['Hear every new order', 'This phone rings when someone buys from you.'],
  rider: ['Hear about new jobs', 'This phone rings when a shop needs a rider.'],
  admin: ['Hear what needs you', 'An alert for new shops, riders and problems.'],
}
const KEEP = ['Keep Creed on your phone', 'It opens like an app. Nothing to download.'] as const

const write = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value)
  } catch {
    /* a private window: it comes back next time */
  }
}
const nothing = () => () => undefined
/** What `FirstMoment` wrote on the page. It stays like that until the person does something about it. */
const told = () => document.documentElement.dataset.can ?? ''
const tellAgain = () => {
  document.documentElement.dataset.can = canStill()
}
const stayAway = (offer: Offer, weeks: number) => {
  write(OFFER_KEY[offer], String(Date.now() + weeks * WEEK))
  tellAgain()
}
/** Pages for looking around: the only ones where the card floats over the page. It must never lie on “Pay” or “Accept”. */
const BROWSING = /^\/((products|categories|deals|vendors(\/[^/]+)?|orders|account)\/?)?$/
/** Where a shop, a rider or the team begins the day. */
const WORK_START = /^\/(vendor|vendor\/orders|rider|admin)$/

/**
 * One small card: turn on alerts, or keep Creed on the phone like an app. Shoppers see it floating while they look around; at work,
 * and after an order, it is a part of the page. There it stands from the first moment or not at all: what comes later pushes the page
 * down under somebody's finger. It stays away for a week once closed.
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
  // null while the page is not awake: then both cards are there, and the style sheet shows the one that `FirstMoment` has chosen
  const still = useSyncExternalStore<string | null>(nothing, told, () => null)
  const [ready, setReady] = useState(false)
  const [closed, setClosed] = useState<Offer[]>([])
  const [prompt, setPrompt] = useState<InstallEvent | null>(null)
  const [steps, setSteps] = useState(false)
  const floats = !inPage && (to === 'visitor' || to === 'customer')

  useEffect(() => {
    if (!floats) return
    const t = setTimeout(() => setReady(true), WAIT[to as keyof typeof WAIT])
    return () => clearTimeout(t)
  }, [to, floats])
  useEffect(() => {
    const onPrompt = (e: Event) => {
      e.preventDefault()
      write(INSTALL_KEY, '1')
      if (floats) tellAgain()
      setPrompt(e as InstallEvent)
    }
    const onInstalled = () => {
      write(INSTALL_KEY, '0')
      stayAway('install', 52)
      setPrompt(null)
      setClosed((c) => [...c, 'install'])
    }
    window.addEventListener('beforeinstallprompt', onPrompt)
    window.addEventListener('appinstalled', onInstalled)
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt)
      window.removeEventListener('appinstalled', onInstalled)
    }
  }, [floats])

  if (!(inPage || (floats ? BROWSING : WORK_START).test(path))) return null
  if (floats && (!ready || still === null)) return null

  const possible: Offer[] = to !== 'visitor' && publicKey ? ['alerts', 'install'] : ['install']
  const left = possible.filter(
    (o) =>
      still?.includes(o) &&
      !closed.includes(o) &&
      (o === 'install' || ['checking', 'off', 'working'].includes(push.phase)),
  )
  const cards = still === null ? possible : left.slice(0, 1)

  const close = (offer: Offer) => {
    stayAway(offer, 1)
    setClosed((c) => [...c, offer])
  }
  const install = async () => {
    if (!prompt) return setSteps(true)
    await prompt.prompt()
    const answer = await prompt.userChoice.catch(() => null)
    setPrompt(null)
    if (answer?.outcome === 'accepted') setClosed((c) => [...c, 'install'])
  }
  return (
    <>
      {cards.map((offer) => {
        const [title, text] = offer === 'alerts' && to !== 'visitor' ? ALERTS[to] : KEEP
        return (
          <aside
            key={offer}
            aria-label={title}
            data-testid="app-offer"
            data-for={still === null ? offer : undefined}
            className={cn(
              'app-offer rounded-[1.4rem] bg-plum-900 p-3 text-white',
              floats
                ? 'app-offer-floats fixed inset-x-3 bottom-[calc(4.6rem+env(safe-area-inset-bottom))] z-20 mx-auto max-w-md shadow-[var(--shadow-pop)] md:bottom-5 md:left-auto md:right-5 md:mx-0 md:w-96'
                : 'mt-5 sm:max-w-xl',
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
                onClick={() => close(offer)}
                aria-label="Not now"
                className="touch-target -mr-1 -mt-1 grid shrink-0 place-items-center rounded-full hover:bg-white/10"
              >
                <Icon name="close" size={20} />
              </button>
            </div>
          </aside>
        )
      })}
      <Sheet open={steps} title="Keep Creed on your phone" onClose={() => setSteps(false)}>
        <ol className="list-decimal space-y-3 pl-5">
          {still?.includes('ios') ? (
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
