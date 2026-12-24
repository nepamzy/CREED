import type { Metadata } from 'next'
import Link from '@/components/ui/link'
import { HelpBody, HelpHero, HelpRows, HelpSteps, StillStuck } from '@/components/shells/help-page'
import { DeliveryBill } from '@/components/shop/trip-bill'
import { ButtonLink } from '@/components/ui/button'
import { formatNaira } from '@/lib/money'
import { facts, listAreas } from '@/server/modules/shop/queries'

export const metadata: Metadata = {
  title: 'Delivery in Kaduna: prices and places',
  description:
    'What delivery costs in Kaduna, where Creed riders go, and how your order gets from the shop to your door.',
  alternates: { canonical: '/delivery' },
}

export default async function Delivery() {
  const [areas, f] = await Promise.all([listAreas(), facts()])
  const zones = [...new Set(areas.map((a) => a.zone))]
  return (
    <>
      <HelpHero
        here="/delivery"
        title="From any shop in Kaduna to your door."
        lead={
          <p>
            You see the price before you pay. A rider collects from the shop, you follow them on the
            map, and nothing counts as delivered until you sign.
          </p>
        }
        bill={
          f &&
          areas.length > 1 && (
            <DeliveryBill
              areas={areas}
              from="city-centre"
              to="sabon-tasha"
              prices={f}
              maxKm={f.delivery_max_km}
            />
          )
        }
      >
        <ButtonLink href="/products" variant="primary" size="lg">
          Start shopping
        </ButtonLink>
      </HelpHero>
      <HelpBody>
        <HelpSteps
          id="how"
          title="How it gets to you"
          steps={[
            {
              icon: 'cart',
              name: 'You order',
              text: 'Pick your area, put the pin on your door and add what the rider should look for: the street, a black gate, the shop opposite.',
            },
            {
              icon: 'package',
              name: 'The shop packs it',
              text: 'The shop accepts your order and gets it ready. You get a message each time something changes.',
            },
            {
              icon: 'bike',
              name: 'A rider brings it',
              text: 'You see who is coming and where they are on the map, from the shop to your street.',
            },
            {
              icon: 'pen',
              name: 'You sign for it',
              text: 'Open it, look, then sign on the rider’s phone or let the rider scan your code.',
            },
          ]}
        />
        <HelpRows
          id="ways"
          title="Other ways to get it"
          rows={[
            {
              name: 'Collect it yourself',
              text: 'Many shops let you come for your order, and then there is no delivery to pay. When it is ready you get a code. Show it at the shop.',
            },
            {
              name: 'The shop’s own rider',
              text: 'Some shops bring their orders themselves, at their own price. You see that price on the shop’s page and at checkout.',
            },
            {
              name: 'Free delivery',
              text: 'A shop can pay the delivery for you once you buy for a certain amount. The shop’s page says how much is missing.',
            },
          ]}
        />
        <HelpRows
          id="know"
          title="Good to know"
          rows={[
            {
              name: 'How long it takes',
              text: 'That depends on the shop, the road and how busy the day is. Your order page always says where your order is. A shop that does not answer within 15 hours loses the order, and your money goes back by itself.',
            },
            {
              name: 'You are not at home',
              text: 'The rider calls you. Somebody else can take the order: tap “Show my code” on your order page and send them a picture of it for the rider to scan.',
            },
            {
              name: 'What the rider sees',
              text: 'Your name, your number and the place, and only until the delivery is over.',
            },
            {
              name: 'More than one shop',
              text: 'Each shop sends its own part, so you pay a delivery for each. Buying from one shop is cheaper.',
            },
            {
              name: 'Something is wrong with it',
              text: (
                <>
                  Do not sign. Tell us from the order page first.{' '}
                  <Link href="/reports">What happens then</Link>
                </>
              ),
            },
          ]}
        />
        {zones.length > 0 && (
          <section aria-labelledby="places">
            <h2
              id="places"
              className="scroll-mt-28 text-xl font-bold leading-tight sm:text-[1.65rem]"
            >
              Where we deliver
            </h2>
            <p className="mt-2 max-w-[64ch] text-muted">
              {areas.length} parts of Kaduna{f && `, up to ${f.delivery_max_km} km from the shop`}.
              If yours is not here, pick the nearest one and put the pin where you are.
            </p>
            <div className="mt-6 grid grid-cols-1 gap-x-8 gap-y-7 sm:grid-cols-2 lg:grid-cols-4">
              {zones.map((z) => (
                <div key={z}>
                  <h3 className="border-b-2 border-ink pb-1.5 font-sans font-bold">{z}</h3>
                  <ul className="mt-2 space-y-1">
                    {areas
                      .filter((a) => a.zone === z)
                      .map((a) => (
                        <li key={a.id}>{a.name}</li>
                      ))}
                  </ul>
                </div>
              ))}
            </div>
            {f && (
              <p className="mt-6 text-sm text-muted">
                Creed riders: {formatNaira(f.delivery_base_kobo)} for the first {f.delivery_base_km}{' '}
                km, then {formatNaira(f.delivery_per_km_kobo)} for each km more, rounded up to the
                next ₦50.
              </p>
            )}
          </section>
        )}
        <StillStuck />
      </HelpBody>
    </>
  )
}
