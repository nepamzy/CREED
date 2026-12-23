import { describe, expect, it } from 'vitest'
import { dealEnd, parseBulk, parseItem } from './item-details'
import { parsePromo } from './promo-details'

const cat = '0b9d4a5e-6f1c-4d51-9a35-0f6f6b2f8c11'
const form = (values: Record<string, string>) => {
  const fd = new FormData()
  for (const [k, v] of Object.entries(values)) fd.set(k, v)
  return fd
}
const item = (values: Record<string, string>) =>
  parseItem(form({ name: 'Power bank', price: '14900', ...values }), { categories: [{ id: cat }] })

describe('an item', () => {
  it('reads what the shop typed', () => {
    const r = item({
      name: '  Power   bank ',
      price: '₦14,900',
      stock: '1,200',
      category: cat,
      condition: 'used',
      unit: 'Piece',
      available: 'on',
      bulk: '[{"qty":"10","price":"13000"},{"qty":"5","price":"14000"},{"qty":"","price":""}]',
    })
    expect(r).toMatchObject({
      ok: true,
      item: {
        name: 'Power bank',
        priceKobo: 1_490_000,
        stock: 1200,
        condition: 'used',
        unit: 'piece',
        available: true,
        categoryId: cat,
        bulk: [
          { min_qty: 5, unit_price_kobo: 1_400_000 },
          { min_qty: 10, unit_price_kobo: 1_300_000 },
        ],
      },
    })
  })

  it('says which box is wrong', () => {
    expect(item({ name: 'x' })).toMatchObject({ ok: false, field: 'name' })
    expect(item({ price: 'free' })).toMatchObject({ ok: false, field: 'price' })
    expect(item({ stock: '-1' })).toMatchObject({ ok: false, field: 'stock' })
    expect(item({ category: 'phones' })).toMatchObject({ ok: false, field: 'category' })
    expect(item({ options: '[{"name":""}]' })).toMatchObject({ ok: false, field: 'options' })
  })

  it('an empty stock box means there is always enough, and nothing ticked means not on sale', () => {
    expect(item({})).toMatchObject({ ok: true, item: { stock: null, available: false } })
  })
})

describe('prices for buying more', () => {
  const rows = (...r: [string, string][]) =>
    parseBulk(JSON.stringify(r.map(([qty, price]) => ({ qty, price }))), 100_000)
  it('must go down as people buy more', () => {
    expect(rows(['3', '900'], ['6', '800'])).toMatchObject({ ok: true })
    expect(rows(['3', '1000'])).toMatchObject({ ok: false, field: 'bulk' })
    expect(rows(['3', '900'], ['6', '900'])).toMatchObject({ ok: false })
    expect(rows(['3', '900'], ['3', '800'])).toMatchObject({ ok: false })
    expect(rows(['1', '900'])).toMatchObject({ ok: false })
    expect(rows(['3', ''])).toMatchObject({ ok: false })
  })
})

describe('the end of a deal', () => {
  it('is midnight in Kaduna', () => {
    expect(dealEnd(1, new Date('2026-12-22T09:00:00Z')).toISOString()).toBe(
      '2026-12-22T23:00:00.000Z',
    )
    expect(dealEnd(7, new Date('2026-12-22T09:00:00Z')).toISOString()).toBe(
      '2026-12-28T23:00:00.000Z',
    )
  })
  it('late in the evening "today" runs through tomorrow', () => {
    expect(dealEnd(1, new Date('2026-12-22T21:30:00Z')).toISOString()).toBe(
      '2026-12-23T23:00:00.000Z',
    )
  })
})

describe('a promo code', () => {
  const promo = (values: Record<string, string>, creed = false) =>
    parsePromo(form({ code: 'kasuwa 10', kind: 'percent', percent: '10', ...values }), { creed })
  it('reads a percentage', () => {
    expect(promo({ maxDiscount: '2000', minSpend: '5000', firstOnly: 'on' })).toMatchObject({
      ok: true,
      promo: {
        code: 'KASUWA10',
        percentBps: 1000,
        maxDiscountKobo: 200_000,
        minSpendKobo: 500_000,
        firstOrderOnly: true,
        perCustomer: 1,
        ends: null,
      },
    })
  })
  it('keeps a shop from selling at a loss with money off', () => {
    expect(promo({ kind: 'amount', amount: '500', minSpend: '600' })).toMatchObject({
      ok: false,
      field: 'minSpend',
    })
    expect(promo({ kind: 'amount', amount: '500', minSpend: '1000' })).toMatchObject({ ok: true })
    expect(promo({ kind: 'amount', amount: '500', minSpend: '500' }, true)).toMatchObject({
      ok: true,
    })
  })
  it('says which box is wrong', () => {
    expect(promo({ code: 'a' })).toMatchObject({ ok: false, field: 'code' })
    expect(promo({ percent: '95' })).toMatchObject({ ok: false, field: 'percent' })
    expect(promo({ days: '5' })).toMatchObject({ ok: false, field: 'days' })
  })
})
