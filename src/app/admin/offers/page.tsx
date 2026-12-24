import type { Metadata } from 'next'
import Link from '@/components/ui/link'
import { LinkList } from '@/components/shop/link-list'
import { Card, PageHeader } from '@/components/ui/card'
import { Section } from '@/components/ui/section'
import { EmptyState } from '@/components/ui/states'
import { PromoForm } from '@/components/vendor/promo-form'
import { PromoList } from '@/components/vendor/promo-list'
import { formatNaira } from '@/lib/money'
import { lagosDate } from '@/lib/time'
import { creditsGiven } from '@/server/modules/admin/queries'
import { listSettings } from '@/server/modules/engagement/queries'
import { promoList } from '@/server/modules/vendors-and-catalogue/shop-desk'

export const metadata: Metadata = { title: 'Offers and credit' }

export default async function Offers() {
  const [codes, credits, settings] = await Promise.all([
    promoList(null),
    creditsGiven(),
    listSettings(),
  ])
  const value = (key: string) => settings.find((s) => s.key === key)?.value
  const on = (key: string) => (value(key) === true ? 'On' : 'Off')
  const gift = Number(value('birthday_gift_kobo') ?? 0)
  return (
    <>
      <PageHeader
        title="Offers and credit"
        subtitle="Creed pays for everything on this page. The shops still get their full price."
      />
      <Section
        id="codes"
        title="Promo codes"
        description="They work in every shop. Put one in a post or a Status picture and see what it brings."
      >
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:items-start">
          <div className="lg:order-last">
            {codes.length > 0 ? (
              <PromoList promos={codes} owner="creed" />
            ) : (
              <EmptyState title="No codes yet" icon="ticket">
                Make your first one. ₦500 off a first order is a good start.
              </EmptyState>
            )}
          </div>
          <Card>
            <PromoForm owner="creed" />
          </Card>
        </div>
      </Section>
      <Section id="running" title="Offers that run by themselves">
        <LinkList
          rows={[
            {
              href: '/admin/settings#referral_enabled',
              icon: 'gift',
              title: 'Invite a friend',
              text: `${formatNaira(Number(value('referral_give_kobo') ?? 0))} for the new customer, ${formatNaira(Number(value('referral_get_kobo') ?? 0))} for the friend`,
              value: on('referral_enabled'),
            },
            {
              href: '/admin/settings#birthday_gift_kobo',
              icon: 'sun',
              title: 'Birthday gift',
              text: 'Credit on the day itself, with good wishes',
              value: gift > 0 ? formatNaira(gift) : 'Only wishes',
            },
            {
              href: '/admin/settings#cart_reminders_enabled',
              icon: 'cart',
              title: 'Remind people of a cart they left',
              text: 'One message a day later',
              value: on('cart_reminders_enabled'),
            },
            {
              href: '/admin/settings#boost_enabled',
              icon: 'bolt',
              title: 'Shops pay for a place at the top',
              text: `${formatNaira(Number(value('boost_day_price_kobo') ?? 0))} a day`,
              value: on('boost_enabled'),
            },
          ]}
        />
      </Section>
      <Section
        id="credit"
        title="Credit given by hand"
        description="Credit is money a customer can spend on Creed. Open a person under Users to give some."
      >
        {credits.length === 0 ? (
          <EmptyState title="Nobody has got credit by hand" icon="coins">
            It is a good way to say sorry when something went wrong.
          </EmptyState>
        ) : (
          <ul className="overflow-hidden rounded-[1.35rem] border border-line bg-card">
            {credits.map((c) => (
              <li
                key={c.id}
                className="flex items-baseline justify-between gap-4 border-line px-4 py-3 not-first:border-t sm:px-5"
              >
                <span className="min-w-0">
                  <Link
                    href={`/admin/users/${c.user_id}`}
                    className="font-semibold text-brand-700 hover:underline"
                  >
                    {c.name}
                  </Link>
                  <span className="block text-sm text-muted [overflow-wrap:anywhere]">
                    {lagosDate(c.at)}
                    {c.by_name ? `, by ${c.by_name}` : ''}
                    {c.note ? `. ${c.note}` : ''}
                  </span>
                </span>
                <span className="nums shrink-0 font-bold">
                  {c.amount_kobo < 0
                    ? `−${formatNaira(-c.amount_kobo)}`
                    : formatNaira(c.amount_kobo)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </>
  )
}
