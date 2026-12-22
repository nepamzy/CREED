import { describe, expect, it } from 'vitest'
import { orderBill, orderStage, stepNames } from './order-view'

const money = {
  items_total_kobo: 3_220_000,
  delivery_fee_kobo: 230_000,
  platform_fee_kobo: 0,
  discount_kobo: 100_000,
  creed_discount_kobo: 80_000,
  gift_kobo: 50_000,
  credit_kobo: 20_000,
  promo_code: 'KADUNA',
  total_kobo: 3_250_000,
  fulfilment: 'delivery' as const,
}

describe('orderStage', () => {
  it('has words for every status the database knows', () => {
    const all =
      'PENDING_PAYMENT PAID VENDOR_REVIEW ACCEPTED PREPARING READY AWAITING_RIDER RIDER_ASSIGNED PICKED_UP_BY_RIDER EN_ROUTE ARRIVAL_DETECTED AWAITING_RECIPIENT_PROOF DELIVERED PICKUP_AWAITING_HANDOVER COMPLETED CANCELLED REFUND_PENDING PARTIALLY_REFUNDED REFUNDED DISPUTED RETURN_REQUESTED RETURN_IN_PROGRESS RETURNED_TO_VENDOR'.split(
        ' ',
      )
    for (const status of all)
      for (const fulfilment of ['delivery', 'pickup'] as const) {
        const s = orderStage({ status, fulfilment })
        expect(s.title.length).toBeGreaterThan(5)
        expect(s.text.length).toBeGreaterThan(5)
      }
  })
  it('only asks the customer to act when there is something to do', () => {
    const waits = ['PENDING_PAYMENT', 'ARRIVAL_DETECTED', 'PICKUP_AWAITING_HANDOVER']
    for (const status of waits)
      expect(orderStage({ status, fulfilment: 'delivery' }).mood).toBe('wait')
    expect(orderStage({ status: 'PREPARING', fulfilment: 'delivery' }).mood).toBe('go')
    expect(orderStage({ status: 'COMPLETED', fulfilment: 'pickup' }).mood).toBe('done')
  })
  it('says when the money is still to be paid', () => {
    expect(orderStage({ status: 'PAID', fulfilment: 'delivery', owes: true }).text).toContain(
      'You pay when it arrives',
    )
    expect(orderStage({ status: 'PAID', fulfilment: 'delivery' }).text).not.toContain('You pay')
  })
  it('promises money back only when money was taken', () => {
    expect(orderStage({ status: 'CANCELLED', fulfilment: 'delivery', paid: true }).text).toContain(
      'Your money goes back',
    )
    expect(orderStage({ status: 'CANCELLED', fulfilment: 'delivery' }).text).toBe(
      'You were not charged.',
    )
  })
  it('names the third step after how the order reaches the customer', () => {
    expect(stepNames('delivery')[2]).toBe('On its way')
    expect(stepNames('pickup')[2]).toBe('Ready')
  })
})

describe('orderBill', () => {
  it('adds up to the total', () => {
    const lines = orderBill(money, [
      { quantity: 2, base_price_kobo: 1_490_000, regular_price_kobo: 1_850_000 },
      { quantity: 1, base_price_kobo: 240_000, regular_price_kobo: null },
    ])
    const sum = lines.reduce((n, l) => n + (l.off ? -l.kobo : l.kobo), 0)
    expect(sum).toBe(money.total_kobo)
    expect(lines[0]).toEqual({ label: '3 items', kobo: 3_940_000 })
    expect(lines.find((l) => l.label === 'Code KADUNA')?.kobo).toBe(130_000)
  })
  it('leaves out delivery for an order that is collected, and adds the payment charge last', () => {
    const lines = orderBill(
      { ...money, fulfilment: 'pickup', delivery_fee_kobo: 0 },
      [{ quantity: 1, base_price_kobo: 3_220_000, regular_price_kobo: 3_220_000 }],
      48_325,
    )
    expect(lines.some((l) => l.label === 'Delivery')).toBe(false)
    expect(lines.at(-1)).toMatchObject({ label: 'Payment charge', kobo: 48_325 })
  })
})
