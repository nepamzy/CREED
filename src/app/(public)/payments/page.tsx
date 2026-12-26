import type { Metadata } from 'next'
import Link from '@/components/ui/link'
import { HelpBody, HelpHero, HelpRows, StillStuck } from '@/components/shells/help-page'
import { Slip, SlipLine, SlipLines, SlipTotal } from '@/components/shop/slip'
import { formatNaira } from '@/lib/money'
import { payChargeKobo } from '@/lib/pay-charge'
import { facts } from '@/server/modules/shop/queries'

export const metadata: Metadata = {
  title: 'Payments: how you pay on Creed',
  description:
    'Pay online with Paystack or when your order is at your door. What each line on the bill is, and what happens to your money.',
  alternates: { canonical: '/payments' },
}

const ITEMS = 1_550_000
const TRIP = 140_000

export default async function Payments() {
  const f = await facts()
  const charge = payChargeKobo(ITEMS + TRIP)
  return (
    <>
      <HelpHero
        here="/payments"
        title="The whole price, before you pay."
        lead={
          <p>
            What you buy, the delivery and the payment charge each stand on their own line. Nothing
            is added later, and you never give the rider cash.
          </p>
        }
        bill={
          <Slip title="An order, line by line" note="An example. Yours is on the checkout page.">
            <SlipLines>
              <SlipLine name="Atamfa, 6 yards">{formatNaira(ITEMS)}</SlipLine>
              <SlipLine name="Delivery">{formatNaira(TRIP)}</SlipLine>
              <SlipLine name="Payment charge">{formatNaira(charge)}</SlipLine>
              <SlipTotal name="You pay">{formatNaira(ITEMS + TRIP + charge)}</SlipTotal>
            </SlipLines>
          </Slip>
        }
      />
      <HelpBody>
        <HelpRows
          id="ways"
          title={f?.door === false ? 'How you pay' : 'Two ways to pay'}
          rows={[
            {
              name: 'Pay now',
              text: 'With your card, a bank transfer or USSD, on the page of Paystack. The shop starts as soon as the payment is in. If you stop halfway nothing is taken, and an order that is not paid ends after 30 minutes.',
            },
            ...(f?.door === false
              ? []
              : [
                  {
                    name: 'Pay when you receive it',
                    text: `For orders up to ${formatNaira(f?.door_max_kobo ?? 5_000_000)}. You order without paying. On a delivery you pay the delivery fee when the rider has your order (the rider sets off once it is in), and for your things when they reach you, on your own phone with card or transfer.`,
                  },
                ]),
          ]}
        />
        <HelpRows
          id="lines"
          title="What each line is"
          rows={[
            {
              name: 'Items',
              text: 'The shop’s price. A price that was cut, a promo code or your store credit comes off here, before you pay.',
            },
            {
              name: 'Delivery',
              text: (
                <>
                  What the trip costs, from the shop to you. The rider gets most of it.{' '}
                  <Link href="/delivery">See the prices</Link>
                </>
              ),
            },
            {
              name: 'Payment charge',
              text: 'Paystack takes this for moving your money: 1.5%, and ₦100 more from ₦2,500 up, never above ₦2,000. Creed keeps none of it. Paystack does not give it back when an order is cancelled.',
            },
          ]}
        />
        <HelpRows
          id="safe"
          title="Your money is safe"
          rows={[
            {
              name: 'Your card',
              text: 'You type your card number on Paystack’s page. Creed never sees it and never keeps it. Nobody from Creed will ask you for your PIN or a code from your bank.',
            },
            {
              name: 'When the shop gets paid',
              text: 'After you have your order and that day has ended. If you report a problem before midnight, the shop waits until it is settled.',
            },
            {
              name: 'If it does not work out',
              text: (
                <>
                  A shop that says no, or an order that never comes: the money for your items and
                  the delivery goes back to the card or account you paid with. Your bank can take up
                  to 10 working days to show it. <Link href="/reports">More about that</Link>
                </>
              ),
            },
            {
              name: 'Your receipt',
              text: 'Every paid order has one. Open the order and choose the receipt: it lists what you paid and carries your signature once you have the order.',
            },
            {
              name: 'You paid, but Creed says you did not',
              text: 'Open the order and tap “I have paid already”. We ask Paystack again. Do not pay a second time: if it still does not show after a few minutes, write to us with the order number.',
            },
          ]}
        />
        <StillStuck />
      </HelpBody>
    </>
  )
}
