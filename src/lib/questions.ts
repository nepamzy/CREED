import { formatNaira } from './money'
import { percent } from './trip-price'

export type Question = {
  q: string
  a: string
  link?: [label: string, href: string]
  /** Other words people type for the same thing. */
  words?: string
}
export type QuestionGroup = { id: string; name: string; items: Question[] }

export type QuestionNumbers = {
  commission_bps: number
  rider_share_bps: number
  door: boolean
  door_max_kobo: number
  delivery_base_kobo: number
  delivery_base_km: number
  delivery_per_km_kobo: number
  delivery_max_km: number
}

/** The questions on /faq. The numbers come from the settings, so an answer is never older than the price. */
export function questions(f: QuestionNumbers | null): QuestionGroup[] {
  return [
    {
      id: 'ordering',
      name: 'Ordering',
      items: [
        {
          q: 'How do I order?',
          a: 'Find what you want, choose the size or colour if there is one, and add it to your cart. In the cart, go to checkout, say where it should go, and pay. You need an account for that. Making one takes about a minute.',
          words: 'buy account sign up',
        },
        {
          q: 'Can I buy from more than one shop at once?',
          a: 'Yes. It is one checkout and one payment. Each shop packs its own part, so the parts can come at different times, and each has its own delivery price.',
        },
        {
          q: 'The shop has not answered. What now?',
          a: 'A shop has 15 hours to accept, counted from when it is open. If it does not, the order ends by itself and your money goes back.',
          words: 'waiting accept slow refund',
        },
        {
          q: 'Can I stop an order?',
          a: 'If you have not paid, cancel it on the order page. If you have paid, write to us at once with the order number. Until a rider has collected it we can stop it, and your money goes back.',
          link: ['Write to us', '/contact'],
          words: 'cancel refund mistake',
        },
        {
          q: 'I cannot find what I am looking for.',
          a: 'Try a shorter word, or the Hausa name. You can also look by category or open a shop you know.',
          link: ['All categories', '/categories'],
          words: 'search',
        },
        {
          q: 'Is there an app?',
          a: 'Creed is an app you put on your phone from the browser. Open the menu of your browser and choose “Add to Home screen” or “Install app”. It takes almost no space and is always up to date.',
          words: 'play store apple iphone android install download',
        },
      ],
    },
    {
      id: 'paying',
      name: 'Paying',
      items: [
        {
          q: 'How can I pay?',
          a: `Online through Paystack: with your card, a bank transfer or USSD.${
            f?.door
              ? ` For orders up to ${formatNaira(f.door_max_kobo)} you can also choose to pay when it arrives.`
              : ''
          }`,
          link: ['How payments work', '/payments'],
          words: 'card transfer ussd bank',
        },
        ...(f?.door
          ? [
              {
                q: 'Can I pay when it arrives?',
                a: `Yes, for orders up to ${formatNaira(f.door_max_kobo)}, except from food shops. The rider comes, you look at what you bought, and you pay on your own phone. Riders do not take cash.`,
                words: 'cash on delivery pod door',
              },
            ]
          : []),
        {
          q: 'What is the payment charge?',
          a: 'It is what Paystack takes for moving your money. You see it on its own line before you pay. Creed keeps none of it.',
          words: 'fee extra charge',
        },
        {
          q: 'I was charged, but the order says it is not paid.',
          a: 'Open the order and tap “I have paid already”: we ask Paystack again. Do not pay a second time. If it still does not show after a few minutes, write to us with the order number.',
          link: ['Write to us', '/contact'],
          words: 'debited failed payment',
        },
        {
          q: 'Is it safe to pay here?',
          a: 'You type your card on Paystack’s page, so Creed never sees your card number. Nobody from Creed will ever ask you for your PIN or a code from your bank. If someone does, do not answer and tell us.',
          words: 'secure scam fraud card',
        },
        {
          q: 'Where do I type a promo code?',
          a: 'On the checkout page, tap “I have a promo code”. What it takes off shows on the bill at once.',
          words: 'discount voucher coupon',
        },
        {
          q: 'Do I get a receipt?',
          a: 'Yes. Open the order and choose the receipt. It is a PDF with what you bought, what you paid and your signature.',
          words: 'pdf invoice',
        },
      ],
    },
    {
      id: 'delivery',
      name: 'Delivery',
      items: [
        {
          q: 'How much is delivery?',
          a: f
            ? `With a Creed rider ${formatNaira(f.delivery_base_kobo)} for the first ${f.delivery_base_km} km and ${formatNaira(f.delivery_per_km_kobo)} for each km more. Some shops use their own riders and set their own price, and some deliver free from a certain amount. You always see the price before you pay.`
            : 'It depends on how far the shop is from you. You always see the price before you pay.',
          link: ['Work out a price', '/delivery'],
          words: 'cost fee price',
        },
        {
          q: 'Do you deliver to my area?',
          a: `Creed covers all of Kaduna town and the places around it${f ? `, up to ${f.delivery_max_km} km from the shop` : ''}.`,
          link: ['See the list', '/delivery#places'],
          words: 'where location kaduna',
        },
        {
          q: 'Where is my order?',
          a: 'Open the order. It says what is happening now, and once the rider is on the way you see them on the map.',
          link: ['My orders', '/orders'],
          words: 'track tracking late map',
        },
        {
          q: 'Can somebody else receive it for me?',
          a: 'Yes. When the rider is there, open the order, tap “Show my code” and send a picture of it to the person at your door. The rider scans it. A new code works for 20 minutes.',
          words: 'not home gateman neighbour',
        },
        {
          q: 'Why do I have to sign?',
          a: 'Your signature shows that the order reached you and nobody else. The rider’s phone compares it with the one you saved. If it is not accepted, the rider can scan your code instead.',
          words: 'signature proof',
        },
        {
          q: 'Can I collect it myself?',
          a: 'If the shop allows it, choose “I will collect it” at checkout and pay no delivery. When it is ready you get a code to show at the shop.',
          words: 'pickup pick up',
        },
      ],
    },
    {
      id: 'problems',
      name: 'Problems and returns',
      items: [
        {
          q: 'Something is missing, broken or wrong.',
          a: 'Open the order and choose “Report a problem” before midnight on the day you got it. If the rider is still with you, do not sign yet.',
          link: ['What happens then', '/reports'],
          words: 'damaged bad refund complaint',
        },
        {
          q: 'Can I return something I do not like?',
          a: 'Ask for a return on the order page. We ask the shop and look at each request on its own. The item has to be unused and complete. Food, and things made or cut for you, cannot go back.',
          words: 'change mind exchange size',
        },
        {
          q: 'When do I get my money back?',
          a: 'We send it the moment it is decided, to the card or account you paid with. Your bank can take up to 10 working days to show it. The payment charge is not part of it, because Paystack keeps that.',
          words: 'refund',
        },
        {
          q: 'My order never came.',
          a: 'Report it from the order page. Without your signature or your code an order does not count as delivered, and the shop is not paid for it.',
          words: 'not received refund',
        },
      ],
    },
    {
      id: 'account',
      name: 'Your account',
      items: [
        {
          q: 'I forgot my password.',
          a: 'On the sign-in page tap “Forgot your password?”. We send an email with a link and a code, and you choose a new one.',
          link: ['Get the email', '/forgot-password'],
          words: 'login sign in reset',
        },
        {
          q: 'Why do you ask for my birthday?',
          a: 'You have to be 18 to have an account, and we like to wish you a happy birthday. Shops and riders never see it.',
          words: 'age date of birth',
        },
        {
          q: 'Who sees my number and address?',
          a: 'The rider sees your name, number and address until the delivery is over. A shop sees your name and what you ordered, and the address only when it brings the order itself. Nobody else.',
          link: ['Privacy', '/legal/privacy'],
          words: 'data private phone',
        },
        {
          q: 'How do I turn messages on or off?',
          a: 'On your messages page you choose what we email you. “Alerts and the app” in your account turns the alerts on your phone on or off.',
          link: ['Your messages', '/notifications'],
          words: 'notification email stop unsubscribe',
        },
        {
          q: 'How do I close my account?',
          a: 'In your account, open “Your data” and ask us to close it. We tell you what we have to keep, such as records of payments.',
          link: ['Your data', '/account/data-requests'],
          words: 'delete remove erase',
        },
      ],
    },
    {
      id: 'work',
      name: 'Selling and riding',
      items: [
        {
          q: 'How do I open a shop?',
          a: 'Fill in one form, add your items and your bank account. Creed looks at every new shop before customers can see it.',
          link: ['Open a shop', '/sell'],
          words: 'vendor sell seller',
        },
        {
          q: 'What does Creed take from a shop?',
          a: `${percent(f?.commission_bps ?? 500)} of what the items cost, only when you sell. Opening a shop is free and there is nothing to pay each month.`,
          link: ['Work out your own', '/sell'],
          words: 'commission fee percent',
        },
        {
          q: 'How do I become a rider?',
          a: `You need a bike, a car or a bicycle and a phone with internet. You keep ${percent(f?.rider_share_bps ?? 8000)} of the delivery price of each trip.`,
          link: ['Ride with Creed', '/ride'],
          words: 'job work money driver',
        },
      ],
    },
  ]
}
