import { describe, expect, it } from 'vitest'
import { linePrice, missingChoice } from './buy-price'

describe('linePrice', () => {
  const bulk = [
    { min_qty: 6, unit_price_kobo: 1_600_000 },
    { min_qty: 12, unit_price_kobo: 1_500_000 },
  ]
  it('uses the bulk price once enough pieces are chosen', () => {
    expect(linePrice(1_850_000, bulk, [], 1)).toEqual({ unit: 1_850_000, total: 1_850_000 })
    expect(linePrice(1_850_000, bulk, [], 6)).toEqual({ unit: 1_600_000, total: 9_600_000 })
    expect(linePrice(1_850_000, bulk, [], 13).unit).toBe(1_500_000)
  })
  it('keeps a deal that is lower than the bulk price', () => {
    expect(linePrice(1_400_000, bulk, [], 12).unit).toBe(1_400_000)
  })
  it('prices half pieces', () => {
    expect(linePrice(100_000, [], [], 1, 2)).toEqual({ unit: 100_000, total: 50_000 })
    expect(linePrice(100_000, [], [], 5, 2).total).toBe(250_000)
    expect(linePrice(1_850_000, bulk, [], 11, 2).unit).toBe(1_850_000)
    expect(linePrice(1_850_000, bulk, [], 12, 2).unit).toBe(1_600_000)
  })
  it('adds what the chosen options cost to every piece', () => {
    const extra = [{ id: 'a', price_delta_kobo: 50_000 }]
    expect(linePrice(1_000_000, [], extra, 3)).toEqual({ unit: 1_050_000, total: 3_150_000 })
  })
})

describe('missingChoice', () => {
  const size = { id: 's', name: 'Size', min: 1, max: 1 }
  const extras = { id: 'e', name: 'Extras', min: 0, max: 2 }
  it('points at the first group that needs a choice', () => {
    expect(missingChoice([size, extras], {})).toBe(size)
    expect(missingChoice([size, extras], { s: ['m'] })).toBeNull()
    expect(missingChoice([size, extras], { s: ['m'], e: ['1', '2', '3'] })).toBe(extras)
  })
})
