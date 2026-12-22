import type { Metadata } from 'next'
import { RiderSignUpForm } from '@/components/auth/rider-sign-up-form'
import { DoorBody, DoorFacts, DoorForm, DoorHero, DoorQuestions } from '@/components/shop/door-page'
import { TripBill } from '@/components/shop/trip-bill'
import { ButtonLink } from '@/components/ui/button'
import { percent } from '@/lib/trip-price'
import { loadPrincipal } from '@/server/modules/identity-and-access/guard'
import { experienceOf, homeFor } from '@/server/modules/identity-and-access/policy'
import { facts, listAreas } from '@/server/modules/shop/queries'

export const metadata: Metadata = {
  title: 'Ride with Creed',
  description:
    'Deliver for shops across Kaduna on your motorcycle, keke, car or bicycle. See the distance and your pay before you accept a trip.',
  alternates: { canonical: '/ride' },
}

/** The rider's door: what a trip pays, and the form to apply. */
export default async function RidePage() {
  const [who, f, areas] = await Promise.all([loadPrincipal(), facts(), listAreas()])
  const share = f?.rider_share_bps ?? 8000
  const role = who.authenticated ? experienceOf(who) : null
  return (
    <>
      <DoorHero
        tone="rider"
        title="Get paid for every trip in Kaduna."
        lead={
          <>
            <p>
              Shops on Creed need orders taken to customers. You see where it goes, how far it is
              and what you earn, and then you decide.
            </p>
            <p>You keep {percent(share)} of the delivery fee.</p>
          </>
        }
        bill={
          f && areas.length > 1 ? (
            <TripBill areas={areas} from="barnawa" to="kawo" prices={f} shareBps={share} />
          ) : undefined
        }
      >
        <ButtonLink href="#start" variant="fresh" size="lg">
          {role === 'rider' ? 'Go to my deliveries' : 'Become a rider'}
        </ButtonLink>
      </DoorHero>
      <DoorBody>
        <DoorFacts
          title="How it works for you"
          facts={[
            {
              icon: 'naira',
              name: 'Your pay is shown first',
              text: 'Every job says where to collect, where to deliver, the distance and your pay, before you accept.',
            },
            {
              icon: 'clock',
              name: 'You choose your hours',
              text: 'Go on duty when you are ready and off when you are done. Nobody gives you a shift.',
            },
            {
              icon: 'map',
              name: 'The map takes you there',
              text: 'You see the shop, then the customer’s place, and you can call them if you cannot find it.',
            },
            {
              icon: 'pen',
              name: 'Proof for every drop-off',
              text: 'The customer signs on your phone. Nobody can say you did not bring it.',
            },
            {
              icon: 'coins',
              name: 'Your pay adds up',
              text: 'The My pay page counts every trip and shows what Creed has sent you.',
            },
            {
              icon: 'store',
              name: 'Riding for one shop?',
              text: 'Ask the shop for its code and you only get that shop’s orders.',
            },
          ]}
        />
        <DoorForm
          title={role ? 'Become a rider' : 'Apply to ride'}
          steps={[
            { name: 'Send this form', text: 'It takes about two minutes.' },
            {
              name: 'We check you',
              text: 'Creed reads every application and may call you before you start.',
            },
            {
              name: 'Agree to the rider rules',
              text: 'Read them once in the app and add your signature.',
            },
            { name: 'Go on duty', text: 'Tap the button and the jobs near you appear.' },
          ]}
        >
          {role ? (
            <div className="rounded-[1.4rem] bg-cuke-100 px-6 py-6">
              <p className="text-lg font-bold">
                {role === 'customer'
                  ? 'You are signed in, so there are only a few boxes left.'
                  : role === 'rider'
                    ? 'You are already a rider on Creed.'
                    : 'This account is used for other work on Creed. Apply with a different email.'}
              </p>
              <ButtonLink
                href={role === 'customer' ? '/rider-apply' : homeFor(role)}
                size="lg"
                className="mt-4"
              >
                {role === 'customer' ? 'Go to the form' : 'Open my dashboard'}
              </ButtonLink>
            </div>
          ) : (
            <RiderSignUpForm areas={areas} />
          )}
        </DoorForm>
        <DoorQuestions
          items={[
            {
              q: 'What do I need?',
              a: (
                <p>
                  A phone with internet and a way to carry things: a motorcycle, a keke, a car, a
                  van, a bicycle, or your own two feet for short trips. You must be 18 or older.
                </p>
              ),
            },
            {
              q: 'Do I need a signature?',
              a: (
                <p>
                  Yes. You draw it once with your finger. It goes on every delivery together with
                  the customer’s, so both of you are protected.
                </p>
              ),
            },
            {
              q: 'Does Creed follow me all day?',
              a: (
                <p>
                  No. Your location is shared only while you carry an order, only with that
                  customer, the shop and Creed’s staff. It stops when you hand the order over.
                </p>
              ),
            },
          ]}
        />
      </DoorBody>
    </>
  )
}
