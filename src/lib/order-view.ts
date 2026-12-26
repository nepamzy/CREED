import type { BillLine } from '@/components/shop/bill'

/** Where an order stands, said to the person who placed it. Pure, so it can be tested. */
export type OrderFacts = {
  status: string
  fulfilment: 'pickup' | 'delivery'
  /** it is paid when it arrives, and has not been paid yet */
  owes?: boolean
  /** the money for it was received */
  paid?: boolean
}
export type OrderStage = {
  /** 0 placed, 1 packing, 2 on its way (or ready to collect), 3 signed */
  step: 0 | 1 | 2 | 3
  title: string
  text: string
  /** wait: the customer has something to do. go: it moves on its own. done: signed for. off: it stopped */
  mood: 'wait' | 'go' | 'done' | 'off'
}

export const stepNames = (f: OrderFacts['fulfilment']) =>
  ['Placed', 'Packing', f === 'delivery' ? 'On its way' : 'Ready', 'Signed'] as const

export function orderStage(o: OrderFacts): OrderStage {
  const delivery = o.fulfilment === 'delivery'
  const later = o.owes ? ` You pay when ${delivery ? 'it arrives' : 'you collect it'}.` : ''
  switch (o.status) {
    case 'PENDING_PAYMENT':
      return {
        step: 0,
        mood: 'wait',
        title: 'Waiting for your payment',
        text: 'The shop starts as soon as your payment lands.',
      }
    case 'PAID':
    case 'VENDOR_REVIEW':
      return {
        step: 0,
        mood: 'go',
        title: 'The shop has your order',
        text: `They check it and start packing.${later}`,
      }
    case 'ACCEPTED':
    case 'PREPARING':
      return {
        step: 1,
        mood: 'go',
        title: 'The shop is packing it',
        text:
          (delivery ? 'Then the shop brings it to you.' : 'We tell you when you can collect it.') +
          later,
      }
    case 'READY':
    case 'AWAITING_RIDER':
      return delivery
        ? {
            step: 1,
            mood: 'go',
            title: 'Packed. It leaves the shop next',
            text: `The shop is done and sends it to you.${later}`,
          }
        : { step: 2, mood: 'go', title: 'Packed and ready', text: `The shop is done.${later}` }
    case 'RIDER_ASSIGNED':
      return {
        step: 1,
        mood: 'go',
        title: 'A rider is going to the shop',
        text: `You can follow them on the map once they have your order.${later}`,
      }
    case 'PICKED_UP_BY_RIDER':
    case 'EN_ROUTE':
      return {
        step: 2,
        mood: 'go',
        title: 'Your order is on its way',
        text: `Follow your rider on the map and keep your phone near you.${later}`,
      }
    case 'ARRIVAL_DETECTED':
    case 'AWAITING_RECIPIENT_PROOF':
      return {
        step: 3,
        mood: 'wait',
        title: 'Your rider is here',
        text: o.owes ? 'Check your things, pay, then sign.' : 'Check your things first, then sign.',
      }
    case 'PICKUP_AWAITING_HANDOVER':
      if (delivery)
        return {
          step: 2,
          mood: 'wait',
          title: 'Your order is on its way',
          text: o.owes
            ? 'The shop is bringing it. Check your things, pay, then sign.'
            : 'The shop is bringing it. Keep your phone near you, then show your code.',
        }
      return {
        step: 2,
        mood: 'wait',
        title: 'Ready. Go and collect it',
        text: o.owes
          ? 'Check your things at the shop, pay, then sign.'
          : 'Check your things at the shop, then sign.',
      }
    case 'DELIVERED':
    case 'COMPLETED':
    case 'PARTIALLY_REFUNDED':
      return {
        step: 3,
        mood: 'done',
        title: delivery ? 'Delivered and signed for' : 'Collected and signed for',
        text: 'It is yours. Your receipt is ready.',
      }
    case 'DISPUTED':
      return {
        step: 3,
        mood: 'off',
        title: 'We are looking into it',
        text: 'A person at Creed is reading your report. We answer in the report itself.',
      }
    case 'RETURN_REQUESTED':
      return {
        step: 3,
        mood: 'off',
        title: 'You asked to return something',
        text: 'We check your request and tell you what to do next.',
      }
    case 'RETURN_IN_PROGRESS':
      return {
        step: 3,
        mood: 'off',
        title: 'Your return is on its way back',
        text: 'We tell you when the shop has it.',
      }
    case 'RETURNED_TO_VENDOR':
      return {
        step: 3,
        mood: 'off',
        title: 'The shop has your return',
        text: 'This order is closed.',
      }
    case 'REFUNDED':
      return {
        step: 0,
        mood: 'off',
        title: 'This order was cancelled',
        text: 'Your money was sent back to the card or account you paid with.',
      }
    default:
      return {
        step: 0,
        mood: 'off',
        title: 'This order was cancelled',
        text: o.paid
          ? 'Your money goes back to the card or account you paid with. Banks can take a few working days.'
          : 'You were not charged.',
      }
  }
}

type Money = {
  items_total_kobo: number
  delivery_fee_kobo: number
  platform_fee_kobo: number
  discount_kobo: number
  creed_discount_kobo: number
  gift_kobo: number
  credit_kobo: number
  promo_code: string | null
  total_kobo: number
  fulfilment: 'pickup' | 'delivery'
}
type Line = {
  quantity: number
  base_price_kobo: number
  regular_price_kobo: number | null
}

/** The bill of one order: what it cost before deals, everything that came off, and the sum. Its lines always add up to the total. */
export function orderBill(o: Money, items: Line[], chargeKobo = 0): BillLine[] {
  const saved = items.reduce(
    (n, i) =>
      n + Math.max(0, (i.regular_price_kobo ?? i.base_price_kobo) - i.base_price_kobo) * i.quantity,
    0,
  )
  const pieces = items.reduce((n, i) => n + i.quantity, 0)
  const code = o.discount_kobo + o.creed_discount_kobo - o.gift_kobo
  const lines: (BillLine | false)[] = [
    { label: pieces === 1 ? '1 item' : `${pieces} items`, kobo: o.items_total_kobo + saved },
    saved > 0 && { label: 'Deals and bulk prices', kobo: saved, off: true },
    o.fulfilment === 'delivery' && { label: 'Delivery', kobo: o.delivery_fee_kobo },
    o.platform_fee_kobo > 0 && { label: 'Service fee', kobo: o.platform_fee_kobo },
    code > 0 && {
      label: o.promo_code ? `Code ${o.promo_code}` : 'Discount',
      kobo: code,
      off: true,
    },
    o.gift_kobo > 0 && { label: 'Welcome gift', kobo: o.gift_kobo, off: true },
    o.credit_kobo > 0 && { label: 'Creed credit', kobo: o.credit_kobo, off: true },
    chargeKobo > 0 && {
      label: 'Payment charge',
      kobo: chargeKobo,
      note: 'Goes to Paystack, not to us or the shop.',
    },
  ]
  return lines.filter((l): l is BillLine => l !== false)
}
