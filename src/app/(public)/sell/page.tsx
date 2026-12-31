import { codeOwner } from '@/server/modules/vendors-and-catalogue/shop-codes'
import type { Metadata } from 'next'
import { ShopSignUpForm } from '@/components/auth/shop-sign-up-form'
import { DoorBody, DoorFacts, DoorForm, DoorHero, DoorQuestions } from '@/components/shop/door-page'
import { EarningsBill } from '@/components/shop/earnings-bill'
import { ButtonLink } from '@/components/ui/button'
import { Icon } from '@/components/ui/icons'
import { formatNaira } from '@/lib/money'
import { percent } from '@/lib/trip-price'
import { loadPrincipal } from '@/server/modules/identity-and-access/guard'
import { experienceOf, homeFor } from '@/server/modules/identity-and-access/policy'
import { facts, listAreas, listCategories } from '@/server/modules/shop/queries'
import { checkInvite } from '@/server/modules/vendor-invites/invites'

type Props = { searchParams: Promise<{ code?: string; invite?: string }> }

/** An invitation link lands here, so its preview in WhatsApp says that it is an invitation. */
export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  const invited = Boolean((await searchParams).invite)
  const description =
    'Open your shop on Creed and sell to all of Kaduna. Opening is free, riders collect from you and your money goes to your bank.'
  if (!invited) return { title: 'Sell on Creed', description, alternates: { canonical: '/sell' } }
  const title = 'You are invited to sell on Creed'
  const images = [{ url: '/brand/share.jpg', width: 1200, height: 630, alt: 'Creed' }]
  return {
    title,
    description,
    robots: { index: false },
    openGraph: { type: 'website', siteName: 'Creed', locale: 'en_NG', title, description, images },
    twitter: { card: 'summary_large_image', title, description, images },
  }
}

/** The shop's door: what selling on Creed is worth, and the form that opens a shop. */
export default async function SellPage({ searchParams }: Props) {
  const asked = await searchParams
  const token = String(asked.invite ?? '')
  const code = String(asked.code ?? '')
    .replace(/[^A-Za-z0-9]/g, '')
    .slice(0, 20)
  const [who, f, categories, areas, invite] = await Promise.all([
    loadPrincipal(),
    facts(),
    listCategories(),
    listAreas(),
    token ? checkInvite(token) : null,
  ])
  const invitedBy = code ? await codeOwner(code) : null
  const bps = f?.commission_bps ?? 500
  const cut = percent(bps)
  const role = who.authenticated ? experienceOf(who) : null
  const closed = Boolean(f?.invite_only) && !invite && !role
  return (
    <>
      <DoorHero
        tone="shop"
        title="Your shop, open to all of Kaduna."
        lead={
          <>
            <p>
              Put what you sell on Creed. People in every part of town can buy it, and a rider comes
              to collect it from you.
            </p>
            <p>
              Opening a shop is free. Creed keeps {cut} when you sell, and nothing when you don’t.
            </p>
          </>
        }
        bill={<EarningsBill commissionBps={bps} />}
      >
        <ButtonLink href="#start" variant="fresh" size="lg">
          {role === 'vendor' ? 'Go to my shop' : 'Open my shop'}
        </ButtonLink>
      </DoorHero>
      <DoorBody>
        <DoorFacts
          title="What you get"
          facts={[
            {
              icon: 'bike',
              name: 'You deliver your way',
              text: 'Use your own rider, or take orders to customers yourself. You set the delivery fee.',
            },
            {
              icon: 'pen',
              name: 'Proof that it arrived',
              text: 'The customer signs when they get the order, so nobody can say it never came.',
            },
            {
              icon: 'bank',
              name: 'Your money in your bank',
              text: 'Your Earnings page lists every sale, what Creed kept and what was sent to your account.',
            },
            {
              icon: 'camera',
              name: 'Photos ready to use',
              text: 'Pick common items from our list, with photos, and only type your price. Or take your own.',
            },
            {
              icon: 'share',
              name: 'A page of your own',
              text: 'Share your shop’s link on WhatsApp and Instagram. It opens with your banner and everything you sell.',
            },
            {
              icon: 'tag',
              name: 'Ways to sell more',
              text: 'Cut a price for a few days, make a promo code, or sell cheaper to people who buy many.',
            },
          ]}
        />
        <DoorForm
          title={role ? 'Open your shop' : 'Open your shop today'}
          steps={[
            { name: 'Tell us about your shop', text: 'This form. It takes about three minutes.' },
            {
              name: 'Set it up',
              text: 'Add your items and prices, your opening hours, a banner and your bank account.',
            },
            {
              name: 'We check it',
              text: 'Creed looks at every new shop before customers can see it.',
            },
            {
              name: 'Orders come in',
              text: 'You get a message, accept the order, pack it and deliver it.',
            },
          ]}
        >
          {role ? (
            <div className="rounded-[1.4rem] bg-cuke-100 px-6 py-6">
              <p className="text-lg font-bold">
                {role === 'customer'
                  ? 'You are signed in, so there is only the shop to describe.'
                  : role === 'vendor'
                    ? 'You already have a shop on Creed.'
                    : 'This account is used for other work on Creed. Open your shop with a different email.'}
              </p>
              <ButtonLink
                href={
                  role === 'customer'
                    ? invitedBy
                      ? `/apply?code=${code}`
                      : '/apply'
                    : homeFor(role)
                }
                size="lg"
                className="mt-4"
              >
                {role === 'customer' ? 'Describe my shop' : 'Open my dashboard'}
              </ButtonLink>
            </div>
          ) : closed ? (
            <div className="rounded-[1.4rem] bg-cuke-100 px-6 py-6">
              <p className="text-lg font-bold">Shops join by invitation for now.</p>
              <p className="mt-1">
                {token
                  ? 'This invitation has been used or cancelled. Ask us for a new one.'
                  : 'Ask us for an invitation and tell us what you sell.'}
              </p>
              <ButtonLink href="/contact" size="lg" className="mt-4">
                Contact Creed
              </ButtonLink>
            </div>
          ) : (
            <>
              {invite && (
                <p className="mb-6 flex items-center gap-3 rounded-2xl bg-cuke-100 px-4 py-3 font-semibold">
                  <Icon name="ticket" className="shrink-0" />
                  {invite.label
                    ? `Your invitation: ${invite.label}`
                    : 'Your invitation is accepted.'}
                </p>
              )}
              <ShopSignUpForm
                code={code}
                invitedBy={invitedBy}
                categories={categories}
                areas={areas}
                invite={invite ? token : undefined}
                commission={cut}
              />
            </>
          )}
        </DoorForm>
        <DoorQuestions
          items={[
            {
              q: 'What does it cost?',
              a: (
                <p>
                  Nothing to open and nothing per month. When an order is completed, Creed keeps{' '}
                  {cut} of what your items cost. Sell for {formatNaira(1_000_000)} and you keep{' '}
                  {formatNaira(1_000_000 - (1_000_000 * bps) / 10_000)}.
                </p>
              ),
            },
            {
              q: 'Do I need a rider?',
              a: (
                <p>
                  Your shop delivers its own orders. Send your rider, or take them yourself. The
                  customer pays your delivery fee with the order, when it reaches them.
                </p>
              ),
            },
            {
              q: 'When does the customer pay?',
              a: (
                <p>
                  {f?.door
                    ? 'When the order reaches them: the goods and the delivery together. A shop whose physical shop Creed has seen may take money first.'
                    : 'Orders are paid online before you prepare them.'}
                </p>
              ),
            },
            {
              q: 'What if a customer says something is wrong?',
              a: (
                <p>
                  They report it on the order and you answer there, with photos if you need them.
                  Creed reads both sides before any money moves.
                </p>
              ),
            },
          ]}
        />
      </DoorBody>
    </>
  )
}
