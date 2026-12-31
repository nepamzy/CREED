import { PDFDocument } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import type { OrderItemRow, OrderRow } from './queries'
import { buildReceiptPdf, paymentFor, plainLetters } from './receipt'

const order = (o: Partial<OrderRow> = {}) =>
  ({
    id: 'o1',
    order_number: 'CRD-001002',
    vendor_name: 'Ɗan Asabe Fabrics',
    fulfilment: 'delivery',
    delivery_point_label: '12 Ali Akilu Road, Ungwan Sarki',
    pickup_location_snapshot: null,
    status: 'COMPLETED',
    items_total_kobo: 1_250_000,
    delivery_fee_kobo: 110_000,
    platform_fee_kobo: 0,
    discount_kobo: 50_000,
    creed_discount_kobo: 0,
    gift_kobo: 0,
    credit_kobo: 0,
    promo_code: 'SALLAH',
    total_kobo: 1_310_000,
    created_at: '2026-12-22T08:10:00Z',
    ...o,
  }) as OrderRow
const item = (o: Partial<OrderItemRow> = {}): OrderItemRow => ({
  id: 'i1',
  product_id: 'p1',
  product_name: 'Ankara, 6 yards',
  quantity: 5,
  regular_price_kobo: null,
  base_price_kobo: 250_000,
  unit_price_kobo: 250_000,
  line_total_kobo: 1_250_000,
  options: [{ group: 'Colour', name: 'Blue and gold', price_delta_kobo: 0 }],
  ...o,
})
const proof = {
  recipient: 'Ada',
  completedAt: '2026-12-22T11:00:00Z',
  signaturePng: null,
  typedText: null,
  arrivalAt: '2026-12-22T10:55:00Z',
}
const pagesOf = async (pdf: Uint8Array) => (await PDFDocument.load(pdf)).getPageCount()

describe('receipt', () => {
  it('fits a small order on one page', async () => {
    const pdf = await buildReceiptPdf({
      order: order(),
      items: [item()],
      paidAt: '2026-12-22T08:12:00Z',
      evidence: { ...proof, method: 'qr' },
    })
    expect(await pagesOf(pdf)).toBe(1)
  })
  it('goes on to more pages for a long order, and survives a broken signature', async () => {
    const pdf = await buildReceiptPdf({
      order: order({ status: 'PARTIALLY_REFUNDED' }),
      items: Array.from({ length: 40 }, (_, n) =>
        item({
          id: `i${n}`,
          product_name: `Item ${n} with a name that is far too long for the line`,
        }),
      ),
      paidAt: '2026-12-22T08:12:00Z',
      back: [{ amount_kobo: 20_000, created_at: '2026-12-23T08:12:00Z' }],
      rehearsal: true,
      evidence: { ...proof, method: 'drawn', signaturePng: new Uint8Array([1, 2, 3]) },
    })
    expect(await pagesOf(pdf)).toBeGreaterThan(2)
  })
  it('works for an order that is collected and not paid yet', async () => {
    const pdf = await buildReceiptPdf({
      order: order({ fulfilment: 'pickup', status: 'PAID', delivery_fee_kobo: 0 }),
      items: [item({ options: [], quantity: 1 })],
      evidence: null,
    })
    expect(await pagesOf(pdf)).toBe(1)
  })
  it('names each payment of a delivery that was paid in two', async () => {
    const o = order({ total_kobo: 70_000, delivery_fee_kobo: 50_000 })
    expect(paymentFor(o, 50_000)).toBe('Delivery fee')
    expect(paymentFor(o, 20_000)).toBe('Items')
    expect(paymentFor(o, 70_000)).toBe('Whole order')
    expect(paymentFor(o, 10_000)).toBe('Part of the order')
    const payments = [50_000, 20_000].map((amount_kobo, n) => ({
      reference: `CRG-${n}`,
      at: '2026-12-22T08:12:00Z',
      amount_kobo,
      charge_kobo: 762,
    }))
    const pdf = await buildReceiptPdf({
      order: o,
      items: [item({ quantity: 1 })],
      paidAt: payments[1]!.at,
      payments,
      evidence: { ...proof, method: 'qr' },
    })
    expect(await pagesOf(pdf)).toBe(1)
  })
  it('keeps names readable without the special letters', () => {
    expect(plainLetters('Ƙasuwar Ɓarci — “Ọlá”')).toBe('Kasuwar Barci - "Olá"')
    expect(plainLetters('Rice 🍚 bag')).toBe('Rice  bag')
  })
})
