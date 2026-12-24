import type { Metadata } from 'next'
import Link from '@/components/ui/link'
import { HelpBody, HelpHero, HelpRows, HelpSteps, StillStuck } from '@/components/shells/help-page'
import { Slip, SlipLine, SlipLines, SlipTotal } from '@/components/shop/slip'
import { ButtonLink } from '@/components/ui/button'
import { formatNaira } from '@/lib/money'
import { payChargeKobo } from '@/lib/pay-charge'

export const metadata: Metadata = {
  title: 'Returns and problems with an order',
  description:
    'Something missing, broken or wrong? Tell Creed the same day. What happens next, and how your money comes back.',
  alternates: { canonical: '/reports' },
}

const ITEMS = 1_550_000
const TRIP = 140_000

export default function Reports() {
  return (
    <>
      <HelpHero
        here="/reports"
        title="Something wrong? Tell us the same day."
        lead={
          <p>
            Open the order and choose “Report a problem” before midnight on the day you got it. The
            shop is not paid until it is settled.
          </p>
        }
        bill={
          <Slip
            title="An order that never came"
            note="An example. If only one item was wrong, the money for that item goes back."
          >
            <SlipLines>
              <SlipLine name="Items">{formatNaira(ITEMS)}</SlipLine>
              <SlipLine name="Delivery">{formatNaira(TRIP)}</SlipLine>
              <SlipLine
                name={
                  <>
                    Payment charge
                    <span className="block text-sm text-muted">
                      Paystack keeps this: {formatNaira(payChargeKobo(ITEMS + TRIP))}
                    </span>
                  </>
                }
              >
                {formatNaira(0)}
              </SlipLine>
              <SlipTotal name="Goes back to you">{formatNaira(ITEMS + TRIP)}</SlipTotal>
            </SlipLines>
          </Slip>
        }
      >
        <ButtonLink href="/orders" variant="primary" size="lg">
          Open my orders
        </ButtonLink>
      </HelpHero>
      <HelpBody>
        <HelpSteps
          id="how"
          title="What happens after you report"
          steps={[
            {
              icon: 'alert',
              name: 'You say what is wrong',
              text: 'Missing, broken, not what you ordered, or it never came. A sentence or two is enough.',
            },
            {
              icon: 'store',
              name: 'The shop answers',
              text: 'The shop and the rider are told and can say what happened from their side.',
            },
            {
              icon: 'shield',
              name: 'Creed decides',
              text: 'A person looks at the order, the signature and what both of you wrote.',
            },
            {
              icon: 'coins',
              name: 'It is put right',
              text: 'You get a new one, you send it back, or you get your money.',
            },
          ]}
        />
        <HelpRows
          id="cases"
          title="Which one is yours?"
          rows={[
            {
              name: 'The rider is still here',
              text: 'Do not sign if something is missing or broken. Say so on the order page while the rider waits. It is the easiest moment to put it right.',
            },
            {
              name: 'You found it later that day',
              text: 'Report it before midnight. Keep the item and the packaging as they are until we answer.',
            },
            {
              name: 'It is already tomorrow',
              text: (
                <>
                  <Link href="/contact">Write to us</Link> with the order number. We will still ask
                  the shop, but it has been paid by then, so we cannot promise you the money.
                </>
              ),
            },
            {
              name: 'You changed your mind',
              text: 'Ask for a return on the order page. We ask the shop and look at each request on its own. The item has to be unused and complete. Food, and things made or cut for you, cannot go back.',
            },
            {
              name: 'You want to stop an order',
              text: (
                <>
                  Not paid yet: cancel it on the order page. Paid:{' '}
                  <Link href="/contact">write to us</Link> at once with the order number. Until a
                  rider has collected it, we can stop it and your money goes back.
                </>
              ),
            },
            {
              name: 'The shop said no',
              text: 'If a shop cannot fill your order, or does not answer within 15 hours, the order ends and your money goes back by itself. You do not have to ask.',
            },
          ]}
        />
        <HelpRows
          id="money"
          title="How your money comes back"
          rows={[
            {
              name: 'Where it goes',
              text: 'To the card or bank account you paid with. Store credit you used comes back to your Creed account.',
            },
            {
              name: 'How long it takes',
              text: 'We send it the moment it is decided. Your bank can take up to 10 working days to show it. The order page says when it left us.',
            },
          ]}
        />
        <p>
          The full rules are in the{' '}
          <Link href="/legal/reports" className="font-semibold text-brand-700 underline">
            reports, returns and cancelled orders policy
          </Link>
          .
        </p>
        <StillStuck />
      </HelpBody>
    </>
  )
}
