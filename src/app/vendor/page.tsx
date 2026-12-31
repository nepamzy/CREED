import { WhatsAppAlertsCard } from '@/components/vendor/whatsapp-alerts-card'
import { whatsappAlertsOpen } from '@/server/modules/engagement/whatsapp-alerts'
import { shopInvitedBy } from '@/server/modules/vendors-and-catalogue/shop-codes'
import type { Metadata } from 'next'
import Link from '@/components/ui/link'
import { AutoRefresh } from '@/components/domain/auto-refresh'
import { HowToVideo } from '@/components/domain/how-to-video'
import { ProductImage } from '@/components/shop/photo'
import { ButtonLink } from '@/components/ui/button'
import { Icon, type IconName } from '@/components/ui/icons'
import { Section } from '@/components/ui/section'
import { ErrorState } from '@/components/ui/states'
import { OpenSwitch } from '@/components/vendor/open-switch'
import { TodayPanel } from '@/components/vendor/today-panel'
import { amount } from '@/lib/amount'
import { formatNaira } from '@/lib/money'
import { opensAt, stars } from '@/lib/shop-text'
import { lagosDay, since } from '@/lib/time'
import { pageStamp } from '@/server/modules/engagement/queries'
import { shopHome, type ShopHome } from '@/server/modules/vendors-and-catalogue/shop-desk'
import { getMyVendor } from '@/server/modules/vendors-and-catalogue/vendor-queries'

export const metadata: Metadata = { title: 'Shop' }

type Step = { href: string; icon: IconName; title: string; text: string }
const many = (n: number, one: string, more: string) => `${n} ${n === 1 ? one : more}`

function waiting(t: ShopHome['todo']): Step[] {
  const list: (Step | false)[] = [
    t.new > 0 && {
      href: '/vendor/orders',
      icon: 'bell',
      title: many(t.new, 'new order', 'new orders'),
      text: t.waiting_since
        ? `Accept it. The customer has waited ${since(t.waiting_since)}.`
        : 'Accept or decline.',
    },
    t.preparing > 0 && {
      href: '/vendor/orders',
      icon: 'package',
      title: `${many(t.preparing, 'order', 'orders')} to pack`,
      text: 'Tap “Ready” when it is packed.',
    },
    t.riders > 0 && {
      href: '/vendor/handover',
      icon: 'bike',
      title: `${many(t.riders, 'rider is', 'riders are')} coming to collect`,
      text: 'Give the parcel only to the rider with the right name.',
    },
    t.pickups > 0 && {
      href: '/vendor/handover',
      icon: 'check-circle',
      title: `${many(t.pickups, 'customer', 'customers')} will collect`,
      text: 'They show a code and sign for it.',
    },
    t.returns > 0 && {
      href: '/vendor/returns',
      icon: 'return',
      title: `${many(t.returns, 'item is', 'items are')} coming back`,
      text: 'Confirm it when it arrives.',
    },
  ]
  return list.filter((s): s is Step => Boolean(s))
}

function nextSteps(h: ShopHome): Step[] {
  const s = h.setup
  const owner = h.shop.role === 'owner'
  const list: (Step | false)[] = [
    s.items === 0 && {
      href: '/vendor/catalogue/quick-add',
      icon: 'plus',
      title: 'Put your first items on sale',
      text: 'Type your prices next to what you sell in our list, or add your own photos.',
    },
    s.items > 0 &&
      s.items < 8 && {
        href: '/vendor/catalogue/new',
        icon: 'plus',
        title: 'Add more items',
        text: `You have ${s.items}. Every item is one more way to be found in the search.`,
      },
    s.without_photo > 0 && {
      href: '/vendor/catalogue?show=photo',
      icon: 'camera',
      title: `Add a photo to ${many(s.without_photo, 'item', 'items')}`,
      text: 'People buy what they can see.',
    },
    owner &&
      !s.bank && {
        href: '/vendor/earnings#bank',
        icon: 'bank',
        title: 'Add your bank account',
        text: 'We need it to pay you.',
      },
    owner &&
      !s.hours && {
        href: '/vendor/profile#hours',
        icon: 'clock',
        title: 'Say when you are open',
        text: 'Without opening hours your shop shows as closed.',
      },
    owner &&
      !s.pin && {
        href: '/vendor/profile#place',
        icon: 'pin',
        title: 'Put your shop on the map',
        text: 'Riders find you, and customers get a fair delivery price.',
      },
    owner &&
      !s.banner && {
        href: '/vendor/profile#banner',
        icon: 'store',
        title: 'Add a picture of your shop',
        text: 'It stands on top of your page and in the list of shops.',
      },
    s.items > 0 &&
      s.deals === 0 && {
        href: '/vendor/catalogue',
        icon: 'tag',
        title: 'Put one item on deal',
        text: 'It gets a tag, a clock and a place on the deals page.',
      },
    owner &&
      s.items > 0 &&
      s.codes === 0 && {
        href: '/vendor/promote#codes',
        icon: 'ticket',
        title: 'Make a promo code',
        text: 'Give it to your WhatsApp group and see how much it brings in.',
      },
    s.items > 0 && {
      href: '/vendor/promote#status',
      icon: 'share',
      title: 'Post your shop on your Status',
      text: 'We draw the picture for you, with your items and prices on it.',
    },
  ]
  return list.filter((x): x is Step => Boolean(x))
}

const Steps = ({ items, strong }: { items: Step[]; strong?: boolean }) => (
  <ul className="overflow-hidden rounded-[1.35rem] border border-line bg-card">
    {items.map((s) => (
      <li key={s.title} className="border-line not-first:border-t">
        <Link href={s.href} className="flex items-center gap-3.5 px-4 py-3.5 hover:bg-surface">
          <span
            className={
              strong
                ? 'grid size-11 shrink-0 place-items-center rounded-full bg-brand-700 text-white'
                : 'grid size-11 shrink-0 place-items-center rounded-full bg-brand-50 text-brand-700'
            }
          >
            <Icon name={s.icon} size={22} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block font-bold">{s.title}</span>
            <span className="block text-muted">{s.text}</span>
          </span>
          <Icon name="chevron-right" size={20} className="shrink-0 text-muted" />
        </Link>
      </li>
    ))}
  </ul>
)

const Things = ({
  rows,
}: {
  rows: { id: string; name: string; photo: number | null; text: string }[]
}) => (
  <ul className="overflow-hidden rounded-[1.35rem] border border-line bg-card">
    {rows.map((r) => (
      <li key={r.id} className="border-line not-first:border-t">
        <Link
          href={`/vendor/catalogue/${r.id}`}
          className="flex items-center gap-3 px-3.5 py-2.5 hover:bg-surface"
        >
          <span className="size-13 shrink-0 overflow-hidden rounded-xl">
            <ProductImage id={r.id} photo={r.photo} sizes="52px" />
          </span>
          <span className="min-w-0">
            <span className="block truncate font-bold">{r.name}</span>
            <span className="nums block text-sm text-muted">{r.text}</span>
          </span>
        </Link>
      </li>
    ))}
  </ul>
)

export default async function ShopHomePage() {
  const vendor = await getMyVendor()
  const [stamp, h] = vendor
    ? await Promise.all([pageStamp('shop', vendor.id), shopHome(vendor.id)])
    : [null, null]
  if (!vendor || !h)
    return <ErrorState title="We could not load your shop">Reload the page in a moment.</ErrorState>
  const todo = waiting(h.todo)
  const [invitedBy, alertsOpen] = await Promise.all([
    shopInvitedBy(vendor.id),
    whatsappAlertsOpen(),
  ])
  const steps = nextSteps(h).slice(0, 4)
  const live = h.shop.status === 'approved'
  return (
    <>
      <AutoRefresh page="shop" id={vendor.id} stamp={stamp} everySeconds={30} />
      <header className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-extrabold [overflow-wrap:anywhere] sm:text-3xl">
            {h.shop.name}
          </h1>
          <p className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-muted">
            {live && (
              <span>
                {h.shop.paused
                  ? 'Paused, nobody can order'
                  : h.shop.open_now
                    ? 'Open now'
                    : opensAt(h.shop.opens_at)}
              </span>
            )}
            {h.shop.rating_count > 0 && (
              <Link
                href="/vendor/reviews"
                className="inline-flex items-center gap-1 hover:underline"
              >
                <Icon name="star" size={16} className="text-star" fill="currentColor" />
                {stars(h.shop.rating_tenths ?? 0)} from {h.shop.rating_count}
              </Link>
            )}
            {invitedBy && <span>Invited by {invitedBy}</span>}
            {h.shop.followers > 0 && (
              <span>{many(h.shop.followers, 'person follows', 'people follow')} you</span>
            )}
          </p>
        </div>
        {live && <OpenSwitch paused={h.shop.paused} />}
      </header>

      {/* a shop that is waiting has time to learn: the guide comes first. Afterwards it moves to the foot */}
      {!live && <HowToVideo who="shop" className="mb-6" />}

      <TodayPanel
        days={h.by_day.map((d) => ({ ...d, label: lagosDay(d.day) }))}
        week={h.week.sales_kobo}
        before={h.week_before.sales_kobo}
      />

      <div className="mt-8 grid grid-cols-1 items-start gap-x-8 lg:grid-cols-2">
        <Section title="Needs you now" id="todo">
          {todo.length > 0 ? (
            <Steps items={todo} strong />
          ) : (
            <p className="flex items-center gap-3 rounded-[1.35rem] border border-line bg-card px-4 py-4">
              <Icon name="check-circle" size={26} className="text-leaf-600" />
              Nothing is waiting for you.
            </p>
          )}
          <Link
            href="/vendor/earnings"
            className="mt-4 flex items-center justify-between gap-4 rounded-[1.35rem] bg-cuke-100 px-5 py-4 hover:bg-cuke-200"
          >
            <span>
              <span className="block font-semibold">To be paid to you</span>
              <span className="display nums block text-2xl font-extrabold">
                {formatNaira(h.balance_kobo)}
              </span>
            </span>
            <Icon name="chevron-right" size={22} className="shrink-0" />
          </Link>
        </Section>
        <Section title="Sell more" id="more">
          <Steps items={steps} />
          <WhatsAppAlertsCard open={alertsOpen} />
        </Section>
      </div>

      <div className="grid grid-cols-1 items-start gap-x-8 lg:grid-cols-2">
        {h.best.length > 0 && (
          <Section title="Best sellers, last 30 days" id="best">
            <Things
              rows={h.best.map((b) => ({
                ...b,
                text: `${b.pieces} sold for ${formatNaira(b.sales_kobo)}`,
              }))}
            />
          </Section>
        )}
        {h.low.length > 0 && (
          <Section title="Running low" id="low">
            <Things
              rows={h.low.map((l) => ({
                ...l,
                text: l.left === 0 ? 'Sold out' : `Only ${amount(l.left)} left`,
              }))}
            />
          </Section>
        )}
        {h.wanted.length > 0 && (
          <Section
            title="People looked for this"
            id="wanted"
            description="They searched on Creed and found nothing. Do you have it?"
          >
            <ul className="overflow-hidden rounded-[1.35rem] border border-line bg-card">
              {h.wanted.map((w) => (
                <li
                  key={w.words}
                  className="flex items-center justify-between gap-3 border-line px-4 py-3 not-first:border-t"
                >
                  <span className="min-w-0">
                    <span className="block font-bold [overflow-wrap:anywhere]">{w.words}</span>
                    <span className="text-sm text-muted">
                      Searched {many(w.times, 'time', 'times')}
                    </span>
                  </span>
                  <ButtonLink
                    href={`/vendor/catalogue/new?name=${encodeURIComponent(w.words)}`}
                    variant="secondary"
                    size="sm"
                  >
                    I have it
                  </ButtonLink>
                </li>
              ))}
            </ul>
          </Section>
        )}
      </div>

      {live && <HowToVideo who="shop" className="mt-8" />}
    </>
  )
}
