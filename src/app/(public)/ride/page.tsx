import type { Metadata } from 'next'
import { RiderSignUpForm } from '@/components/auth/rider-sign-up-form'
import { DoorBody, DoorFacts, DoorForm, DoorHero, DoorQuestions } from '@/components/shop/door-page'
import { ButtonLink } from '@/components/ui/button'
import { loadPrincipal } from '@/server/modules/identity-and-access/guard'
import { experienceOf, homeFor } from '@/server/modules/identity-and-access/policy'
import { listAreas } from '@/server/modules/shop/queries'

export const metadata: Metadata = {
  title: 'Ride with Creed',
  description:
    'Ride for a shop in Kaduna on your motorcycle, keke, car or bicycle. Join with the shop’s code.',
  alternates: { canonical: '/ride' },
}

/** The rider's door: join a shop with its code. */
export default async function RidePage() {
  const [who, areas] = await Promise.all([loadPrincipal(), listAreas()])
  const role = who.authenticated ? experienceOf(who) : null
  return (
    <>
      <DoorHero
        tone="rider"
        title="Ride for a shop in Kaduna."
        lead={
          <p>
            Every shop on Creed delivers its own orders. Get the shop’s code, join its team, and the
            app shows you where each order goes.
          </p>
        }
      >
        <ButtonLink href="#start" variant="fresh" size="lg">
          {role === 'rider' ? 'Go to my deliveries' : 'Join a shop'}
        </ButtonLink>
      </DoorHero>
      <DoorBody>
        <DoorFacts
          title="How it works for you"
          facts={[
            {
              icon: 'store',
              name: 'You ride for a shop',
              text: 'Ask the shop for its code. You get that shop’s orders.',
            },
            {
              icon: 'naira',
              name: 'Your delivery money',
              text: 'When the shop chooses you, the delivery fee of an online payment goes to your bank account.',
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
          ]}
        />
        <DoorForm
          title="Join a shop"
          steps={[
            { name: 'Get the code', text: 'The shop makes it under My riders.' },
            { name: 'Send this form', text: 'It takes about two minutes.' },
            {
              name: 'Agree to the rider rules',
              text: 'Read them once in the app and add your signature.',
            },
            { name: 'Add your bank account', text: 'So the delivery money can reach you.' },
          ]}
        >
          {role ? (
            <div className="rounded-[1.4rem] bg-cuke-100 px-6 py-6">
              <p className="text-lg font-bold">
                {role === 'customer'
                  ? 'You are signed in, so you only need the shop’s code.'
                  : role === 'rider'
                    ? 'You are already a rider on Creed.'
                    : 'This account is used for other work on Creed. Join with a different email.'}
              </p>
              <ButtonLink
                href={role === 'customer' ? '/rider-apply' : homeFor(role)}
                size="lg"
                className="mt-4"
              >
                {role === 'customer' ? 'Type the code' : 'Open my dashboard'}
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
