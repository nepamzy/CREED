import type { Metadata } from 'next'
import Link from '@/components/ui/link'
import { HelpBody, HelpHero, HelpRows } from '@/components/shells/help-page'
import { SignedBill } from '@/components/shop/signed-bill'
import { ButtonLink } from '@/components/ui/button'
import { percent } from '@/lib/trip-price'
import { facts, listAreas, listCategories } from '@/server/modules/shop/queries'

export const metadata: Metadata = {
  title: 'About Creed',
  description:
    'Creed puts the shops of Kaduna on your phone and brings what you buy to your door, signed for.',
  alternates: { canonical: '/about' },
}

export default async function About() {
  const [f, areas, categories] = await Promise.all([facts(), listAreas(), listCategories()])
  const share = percent(f?.rider_share_bps ?? 8000)
  return (
    <>
      <HelpHero
        title="Kaduna’s shops, on your phone."
        lead={
          <>
            <p>
              Atamfa in Kasuwan Bacci, a phone in Kawo, jollof in Barnawa: buying it used to mean a
              whole day in town. Creed puts the shops of Kaduna in one place and sends a rider to
              your door.
            </p>
            <p>
              The name is the promise. We say what it costs, we say when it comes, and nothing
              counts as delivered until you sign.
            </p>
          </>
        }
        bill={<SignedBill className="mx-auto" />}
      >
        <ButtonLink href="/products" variant="primary" size="lg">
          Start shopping
        </ButtonLink>
        <ButtonLink href="/sell" variant="secondary" size="lg">
          Open a shop
        </ButtonLink>
      </HelpHero>
      <HelpBody>
        <HelpRows
          id="who"
          title="Who does what"
          rows={[
            {
              name: 'You',
              text: `Look through ${categories.length > 0 ? `${categories.length} kinds of things, ` : ''}pay for what you choose and sign when it arrives.`,
            },
            {
              name: 'The shops',
              text: 'Independent businesses in Kaduna. They choose what they sell and what it costs, and they pack your order. Creed looks at every shop before it opens.',
            },
            {
              name: 'The riders',
              text: `People from Kaduna on their own bikes. They keep ${share} of the delivery price of every trip. Creed looks at every rider before the first one.`,
            },
            {
              name: 'Creed',
              text: 'We run the app, take the payments, pay the shops and the riders, and step in when something goes wrong.',
            },
          ]}
        />
        <HelpRows
          id="promise"
          title="What we hold ourselves to"
          rows={[
            {
              name: 'The whole price first',
              text: 'Items, delivery and the payment charge are on the bill before you pay. Nothing is added afterwards.',
            },
            {
              name: 'Proof at the door',
              text: 'Your signature or your code ends a delivery, and nothing else does. That protects you, the shop and the rider.',
            },
            {
              name: 'Your money back',
              text: (
                <>
                  If a shop cannot fill your order or it does not come, the money for your items and
                  the delivery goes back. <Link href="/reports">How that works</Link>
                </>
              ),
            },
            {
              name: 'Honest reviews',
              text: 'Only people who bought something can review it. A shop can answer a review, but it cannot remove one.',
            },
          ]}
        />
        <section
          aria-labelledby="grow-h"
          className="on-dark flex flex-wrap items-center justify-between gap-6 rounded-[1.75rem] bg-plum-900 px-6 py-8 text-white sm:px-10"
        >
          <div className="max-w-[44ch]">
            <h2 id="grow-h" className="text-xl font-bold sm:text-[1.65rem]">
              {areas.length > 0 ? `In ${areas.length} parts of Kaduna` : 'All over Kaduna'}
            </h2>
            <p className="mt-2 text-plum-text">
              From Rigachikun to Kakuri. You sell something here, or you have a bike and time? Work
              with us.
            </p>
          </div>
          <div className="flex flex-wrap gap-3">
            <ButtonLink href="/sell" variant="fresh" size="lg">
              Sell on Creed
            </ButtonLink>
            <ButtonLink
              href="/ride"
              size="lg"
              className="bg-transparent! inset-ring-[1.5px] inset-ring-white/60 hover:bg-white/10!"
            >
              Ride with Creed
            </ButtonLink>
          </div>
        </section>
      </HelpBody>
    </>
  )
}
