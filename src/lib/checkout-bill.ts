import type { BillLine } from '@/components/shop/bill'
import type { Checkout } from '@/server/modules/cart-and-checkout/types'

/** What Paystack adds for paying online: once for everything paid now, and once for every order paid at the door. */
export const onlineCharge = (c: Checkout) =>
  c.pay_now_charge_kobo + c.groups.reduce((n, g) => n + g.door_charge_kobo, 0)

/** Everything the customer hands over in the end, charges included. */
export const grandTotal = (c: Checkout) => c.total_kobo + onlineCharge(c)

/** Delivery was asked for, but without an address there is no price for it yet. */
export const deliveryUnknown = (c: Checkout) =>
  c.groups.some((g) => g.problems.some((p) => p.code === 'address_missing'))

/** The lines of the bill, from the first price to what is left to pay. Lines that are zero are left out, except delivery. */
export function billLines(c: Checkout): BillLine[] {
  const deliveries = c.groups.filter((g) => g.fulfilment === 'delivery')
  const promo = c.promo?.ok ? c.promo.amount_kobo : 0
  const lines: (BillLine | false)[] = [
    { label: c.pieces === 1 ? '1 item' : `${c.pieces} items`, kobo: c.regular_kobo },
    c.regular_kobo > c.goods_kobo && {
      label: 'Deals and bulk prices',
      kobo: c.regular_kobo - c.goods_kobo,
      off: true,
    },
    deliveries.length > 0 && {
      label: deliveries.length > 1 ? `Delivery from ${deliveries.length} shops` : 'Delivery',
      kobo: c.delivery_kobo,
      text: deliveryUnknown(c) ? 'Add your address' : undefined,
    },
    promo > 0 && { label: `Code ${c.promo!.code}`, kobo: promo, off: true },
    c.gift_kobo > 0 && { label: 'Welcome gift', kobo: c.gift_kobo, off: true },
    c.credit_kobo > 0 && { label: 'Creed credit', kobo: c.credit_kobo, off: true },
    onlineCharge(c) > 0 && {
      label: 'Payment charge',
      kobo: onlineCharge(c),
      note: 'Goes to Paystack, not to us or the shop.',
    },
  ]
  return lines.filter((l): l is BillLine => l !== false)
}

/** One sum, or two when part is paid now and part at the door. */
export function billTotals(c: Checkout): { label: string; kobo: number; note?: string }[] {
  const door = c.door_items_kobo + c.groups.reduce((n, g) => n + g.door_charge_kobo, 0)
  if (deliveryUnknown(c))
    return [{ label: 'Before delivery', kobo: c.pay_now_total_kobo + door }]
  if (door === 0) return [{ label: 'You pay', kobo: c.pay_now_total_kobo }]
  if (c.pay_now_total_kobo === 0) return [{ label: 'You pay when it arrives', kobo: door }]
  return [
    { label: 'You pay now', kobo: c.pay_now_total_kobo },
    { label: 'You pay when it arrives', kobo: door },
  ]
}
