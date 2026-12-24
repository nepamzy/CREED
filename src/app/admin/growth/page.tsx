import type { Metadata } from 'next'
import Link from '@/components/ui/link'
import { GoalLine, type Goal } from '@/components/admin/goal-line'
import { BarChart } from '@/components/ui/bar-chart'
import { Card, PageHeader } from '@/components/ui/card'
import { Figures, changeOf } from '@/components/ui/figures'
import { Icon } from '@/components/ui/icons'
import { LinkTabs } from '@/components/ui/list-controls'
import { RankList } from '@/components/ui/rank-list'
import { Section } from '@/components/ui/section'
import { ErrorState } from '@/components/ui/states'
import { formatNaira, shortNaira } from '@/lib/money'
import { lagosDay } from '@/lib/time'
import { adminGrowth, type Growth } from '@/server/modules/admin/queries'
import { listSettings } from '@/server/modules/engagement/queries'

export const metadata: Metadata = { title: 'Growth' }

const PERIODS = [7, 30, 90]
const share = (n: number, of: number) => (of > 0 ? Math.round((n * 100) / of) : 0)

/** What it takes, day by day, to end the month at the goal. */
function road(goal: Goal, today: string, averageKobo: number): string | null {
  const [y, m, d] = today.split('-').map(Number) as [number, number, number]
  const left = new Date(Date.UTC(y, m, 0)).getUTCDate() - d + 1
  const missing = goal.goal_kobo - goal.month_sales_kobo
  if (missing <= 0) return 'The goal of this month is reached. Set a higher one in Settings.'
  const perDay = missing / left
  const orders = averageKobo > 0 ? Math.ceil(perDay / averageKobo) : 0
  return `To reach it you need ${shortNaira(Math.round(perDay))} a day until the month ends${
    orders > 0
      ? `, which is about ${orders.toLocaleString('en-NG')} orders a day at ${formatNaira(Math.round(averageKobo / 100) * 100)} each`
      : ''
  }.`
}

type Tip = { text: string; href: string; link: string }
/** The next things worth doing, read from the numbers. */
function tips(g: Growth, on: (key: string) => boolean): Tip[] {
  const out: Tip[] = []
  const wish = g.not_found[0]
  if (wish)
    out.push({
      text: `“${wish.words}” was looked for ${wish.times} ${wish.times === 1 ? 'time' : 'times'} and nobody sells it yet. Find a shop that does.`,
      href: '/admin/invites',
      link: 'Invite a shop',
    })
  if (g.riders_ready < 3)
    out.push({
      text:
        g.riders_ready === 0
          ? 'No rider can work right now, so nothing gets delivered.'
          : `Only ${g.riders_ready} ${g.riders_ready === 1 ? 'rider' : 'riders'} can take deliveries. More riders make deliveries faster.`,
      href: '/admin/riders',
      link: 'See riders',
    })
  const lost = g.steps.carts - g.steps.buyers
  if (lost > 0 && share(g.steps.buyers, g.steps.carts) < 60 && !on('cart_reminders_enabled'))
    out.push({
      text: `${lost} ${lost === 1 ? 'person' : 'people'} filled a cart and did not order. A reminder brings some of them back.`,
      href: '/admin/settings#cart_reminders_enabled',
      link: 'Switch on reminders',
    })
  if (!on('referral_enabled'))
    out.push({
      text: '“Invite a friend” is off. It is the cheapest way to get new customers: you only pay when a friend really orders.',
      href: '/admin/settings#referral_enabled',
      link: 'Look at it',
    })
  if (g.now.buyers >= 10 && g.now.repeat_percent < 30)
    out.push({
      text: `Only ${g.now.repeat_percent}% of buyers ordered more than once. A code for the second order helps.`,
      href: '/admin/offers',
      link: 'Make a code',
    })
  if (!on('boost_enabled') && g.products_live >= 50)
    out.push({
      text: 'Shops can pay you to show an item at the top. That is off now.',
      href: '/admin/settings#boost_enabled',
      link: 'Look at it',
    })
  return out.slice(0, 4)
}

export default async function GrowthPage({
  searchParams,
}: {
  searchParams: Promise<{ days?: string }>
}) {
  const asked = Number((await searchParams).days)
  const days = PERIODS.includes(asked) ? asked : 30
  const [g, settings] = await Promise.all([adminGrowth(days), listSettings()])
  if (!g) return <ErrorState>The numbers could not be read.</ErrorState>
  const on = (key: string) => settings.find((s) => s.key === key)?.value === true
  const next = tips(g, on)
  const { now, before, steps } = g
  const way = road(g.goal, g.by_day.at(-1)!.day, now.average_order_kobo)
  const earned: [string, number][] = [
    ['Commission from shops', now.commission_kobo],
    ['Creed’s part of deliveries', now.delivery_kept_kobo],
    ['Places at the top', now.sponsored_kobo],
    ['Service fee', now.service_fee_kobo],
  ]
  return (
    <>
      <PageHeader title="Growth" subtitle="How Creed sells, and what to do next to sell more." />
      <section
        aria-label="The goal of this month"
        className="on-dark zig-bottom mb-6 rounded-t-[1.75rem] bg-plum-900 px-5 pb-12 pt-6 text-plum-text sm:px-8 sm:pt-8"
      >
        <p className="text-lg font-semibold">Sold this month</p>
        <p className="display nums mb-5 mt-1 text-[clamp(2.2rem,9vw,3.6rem)] font-extrabold leading-none tracking-tight text-white">
          {formatNaira(g.goal.month_sales_kobo)}
        </p>
        <GoalLine goal={g.goal} />
        {way && <p className="mt-4 max-w-2xl text-white">{way}</p>}
      </section>

      {next.length > 0 && (
        <Section id="next" title="Do this next">
          <ol className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            {next.map((t) => (
              <li key={t.text}>
                <Link
                  href={t.href}
                  className="flex h-full items-start gap-3.5 rounded-[1.35rem] bg-cuke-100 p-4 hover:bg-cuke-200 sm:p-5"
                >
                  <Icon name="sprout" size={26} className="mt-0.5 shrink-0 text-leaf-700" />
                  <span>
                    <span className="block text-lg leading-snug">{t.text}</span>
                    <span className="mt-1.5 block font-bold text-leaf-700 underline underline-offset-4">
                      {t.link}
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ol>
        </Section>
      )}

      <LinkTabs
        label="Period"
        active={String(days)}
        tabs={PERIODS.map((d) => ({
          key: String(d),
          label: `${d} days`,
          href: `/admin/growth?days=${d}`,
        }))}
      />
      <Figures
        items={[
          {
            label: 'Sales',
            value: formatNaira(now.sales_kobo),
            change: changeOf(now.sales_kobo, before.sales_kobo),
          },
          { label: 'Orders', value: now.orders, change: changeOf(now.orders, before.orders) },
          {
            label: 'An order, on average',
            value: formatNaira(Math.round(now.average_order_kobo / 100) * 100),
            change: changeOf(now.average_order_kobo, before.average_order_kobo),
          },
          {
            label: 'Creed earned',
            value: formatNaira(now.creed_earned_kobo),
            change: changeOf(now.creed_earned_kobo, before.creed_earned_kobo),
          },
          { label: 'Buyers', value: now.buyers, change: changeOf(now.buyers, before.buyers) },
          {
            label: 'First order ever',
            value: now.new_buyers,
            change: changeOf(now.new_buyers, before.new_buyers),
          },
          { label: 'Ordered more than once', value: `${now.repeat_percent}%`, note: 'of buyers' },
          {
            label: 'Stopped or sent back',
            value: now.not_completed,
            note: `${share(now.not_completed, now.orders + now.not_completed)}% of all orders`,
          },
        ]}
      />
      <Section id="days" title="Sales day by day">
        <Card>
          <BarChart
            label={`Sales of the last ${days} days`}
            unit="naira"
            data={g.by_day.map((d) => ({
              label: lagosDay(d.day),
              value: d.sales_kobo,
              note: `${d.orders} ${d.orders === 1 ? 'order' : 'orders'}`,
            }))}
          />
        </Card>
      </Section>
      <div className="grid grid-cols-1 gap-x-8 lg:grid-cols-2">
        <Section id="steps" title="From a visit to an order">
          <Card>
            <RankList
              empty=""
              rows={[
                {
                  name: 'Visits',
                  value: steps.visits,
                  shown: steps.visits.toLocaleString('en-NG'),
                },
                {
                  name: 'New accounts',
                  value: steps.signups,
                  shown: steps.signups.toLocaleString('en-NG'),
                },
                {
                  name: 'People who filled a cart',
                  value: steps.carts,
                  shown: steps.carts.toLocaleString('en-NG'),
                },
                {
                  name: 'People who ordered',
                  value: steps.buyers,
                  shown: steps.buyers.toLocaleString('en-NG'),
                },
              ]}
            />
          </Card>
        </Section>
        <Section id="earned" title="What Creed earned">
          <Card>
            <dl className="space-y-2.5">
              {earned
                .filter(([, k], i) => k > 0 || i < 2)
                .map(([name, kobo]) => (
                  <div key={name} className="flex justify-between gap-4">
                    <dt>{name}</dt>
                    <dd className="nums font-semibold">{formatNaira(kobo)}</dd>
                  </div>
                ))}
              {now.given_away_kobo > 0 && (
                <div className="flex justify-between gap-4 text-muted">
                  <dt>Offers, credit and refunds that Creed paid</dt>
                  <dd className="nums font-semibold">−{formatNaira(now.given_away_kobo)}</dd>
                </div>
              )}
              <div className="flex justify-between gap-4 border-t border-line pt-3 text-lg font-bold">
                <dt>Left for Creed</dt>
                <dd className="nums">{formatNaira(now.creed_earned_kobo)}</dd>
              </div>
            </dl>
            <p className="mt-3 text-sm text-muted">
              Paystack’s charge is paid by the customer on top, so it is not in here.
            </p>
          </Card>
        </Section>
        <Section
          id="missing"
          title="Looked for, not found"
          description="People typed this and nothing came up. Each one is a sale you can still win."
        >
          <Card>
            <RankList
              empty="Everything people looked for was there."
              rows={g.not_found.map((w) => ({
                name: w.words,
                value: w.times,
                shown: `${w.times} ${w.times === 1 ? 'time' : 'times'}`,
              }))}
            />
          </Card>
        </Section>
        <Section
          id="searched"
          title="Looked for most"
          description="Good words for your posts and Status pictures."
        >
          <Card>
            <RankList
              empty="Nobody has searched yet."
              rows={g.searched.map((w) => ({
                name: w.words,
                value: w.times,
                shown: `${w.times} ${w.times === 1 ? 'time' : 'times'}`,
              }))}
            />
          </Card>
        </Section>
        <Section id="shops" title="Shops that sell most">
          <Card>
            <RankList
              empty="No sales in this period yet."
              rows={g.top_shops.map((s) => ({
                name: s.name,
                value: s.sales_kobo,
                shown: formatNaira(s.sales_kobo),
                note: `${s.orders} ${s.orders === 1 ? 'order' : 'orders'}`,
              }))}
            />
          </Card>
        </Section>
        <Section id="items" title="Items that sell most">
          <Card>
            <RankList
              empty="No sales in this period yet."
              rows={g.top_products.map((s) => ({
                name: s.name,
                value: s.sales_kobo,
                shown: formatNaira(s.sales_kobo),
                note: `${s.pieces} sold`,
              }))}
            />
          </Card>
        </Section>
        <Section id="areas" title="Where orders go">
          <Card>
            <RankList
              empty="No deliveries in this period yet."
              rows={g.top_areas.map((a) => ({
                name: a.name,
                value: a.orders,
                shown: `${a.orders} ${a.orders === 1 ? 'order' : 'orders'}`,
              }))}
            />
          </Card>
        </Section>
        <Section id="ready" title="Ready to sell">
          <Figures
            className="mb-0!"
            items={[
              { label: 'Open shops', value: g.shops_open, href: '/admin/vendors' },
              { label: 'Riders', value: g.riders_ready, href: '/admin/riders' },
              { label: 'Items on sale', value: g.products_live, href: '/admin/products' },
            ]}
          />
        </Section>
      </div>
    </>
  )
}
