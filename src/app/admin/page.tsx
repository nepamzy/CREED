import type { Metadata } from 'next'
import { NeedsYou, type Need } from '@/components/admin/needs-you'
import { OrderLines } from '@/components/admin/order-lines'
import { StuckOrders } from '@/components/admin/stuck-orders'
import { TodayBoard } from '@/components/admin/today-board'
import { ButtonLink } from '@/components/ui/button'
import { Figures, type Figure } from '@/components/ui/figures'
import { PageHeader } from '@/components/ui/card'
import { mayOpen } from '@/components/shells/nav-for'
import { Section } from '@/components/ui/section'
import { ErrorState } from '@/components/ui/states'
import { formatNaira } from '@/lib/money'
import { lagosDay } from '@/lib/time'
import { adminToday } from '@/server/modules/admin/queries'
import { adminOverview } from '@/server/modules/engagement/queries'
import { checkAccess } from '@/server/modules/identity-and-access/guard'

export const metadata: Metadata = { title: 'Today' }

const need = (n: number | undefined, one: string, many: string, href: string): Need => ({
  n: Number(n ?? 0),
  one,
  many,
  href,
})

export default async function AdminHome() {
  const [t, o, { who: me }] = await Promise.all([
    adminToday(),
    adminOverview(),
    checkAccess({ aal: 'aal2' }),
  ])
  if (!t) return <ErrorState>Today’s numbers could not be read.</ErrorState>
  const w = o ?? {}
  const figures: Figure[] = [
    {
      label: 'Shops open now',
      value: t.shops_open_now,
      note: `of ${t.shops}`,
      href: '/admin/vendors',
    },
    {
      label: 'Riders working',
      value: t.riders_working,
      note: `of ${t.riders}`,
      href: '/admin/riders',
    },
    { label: 'On the way', value: t.on_the_way, note: `${t.finished_today} arrived today` },
    { label: 'New people today', value: t.new_people_today },
  ]
  if (t.owed_shops_kobo !== null)
    figures.push({
      label: 'To pay to shops',
      value: formatNaira(t.owed_shops_kobo),
      href: '/admin/shop-pay',
    })
  if (t.owed_riders_kobo !== null)
    figures.push({
      label: 'To pay to riders',
      value: formatNaira(t.owed_riders_kobo),
      href: '/admin/rider-pay',
    })
  return (
    <>
      <PageHeader title="Today" subtitle={lagosDay(t.days.at(-1)!.day)} />
      <TodayBoard
        days={t.days.map((d) => ({
          label: lagosDay(d.day),
          orders: d.orders,
          sales_kobo: d.sales_kobo,
        }))}
        goal={t.goal}
      />
      <Figures
        items={figures}
        className={figures.length === 6 ? 'mt-6 lg:[&>div]:basis-[calc(33.33%-1px)]' : 'mt-6'}
      />

      {t.stuck.length > 0 && (
        <Section
          id="stuck"
          title="Orders that are stuck"
          description="They take longer than they should. A phone call usually helps."
        >
          <StuckOrders rows={t.stuck} />
        </Section>
      )}

      <div className="grid grid-cols-1 gap-x-8 lg:grid-cols-2">
        <Section id="needs-you" title="Needs you now">
          <NeedsYou
            items={[
              need(
                w.guard_open,
                'warning from the guard',
                'warnings from the guard',
                '/admin/security',
              ),
              need(
                w.vendor_applications_pending,
                'shop wants to open',
                'shops want to open',
                '/admin/applications',
              ),
              need(
                w.rider_applications_pending,
                'rider wants to start',
                'riders want to start',
                '/admin/applications#riders',
              ),
              need(
                w.rider_issues_open,
                'rider has a problem on the road',
                'riders have a problem on the road',
                '/admin/rider-issues',
              ),
              need(
                w.payment_flags_open,
                'payment to look at',
                'payments to look at',
                '/admin/payments',
              ),
              need(
                w.refunds_need_reconciliation,
                'refund that Paystack did not answer',
                'refunds that Paystack did not answer',
                '/admin/payments#refunds',
              ),
              need(
                w.cases_open,
                'report from a customer',
                'reports from customers',
                '/admin/cases',
              ),
              need(w.returns_waiting, 'return to decide', 'returns to decide', '/admin/returns'),
              need(w.messages_new, 'new message', 'new messages', '/admin/messages'),
              need(
                w.review_reports_open,
                'review that someone reported',
                'reviews that someone reported',
                '/admin/reviews',
              ),
              need(
                w.data_requests_open,
                'person asks about their data',
                'people ask about their data',
                '/admin/data-requests',
              ),
              need(
                w.messages_failed,
                'message that could not be sent',
                'messages that could not be sent',
                '/admin/jobs',
              ),
            ].filter((x) => mayOpen(x.href, me.roles))}
          />
        </Section>
        <Section
          id="latest"
          title="Latest orders"
          actions={
            <ButtonLink href="/admin/orders" variant="secondary" size="sm">
              All orders
            </ButtonLink>
          }
        >
          <OrderLines
            rows={t.recent}
            empty="No orders yet. They show here as soon as they come in."
          />
        </Section>
      </div>
    </>
  )
}
