import { describe, expect, it } from 'vitest'
import { canPick, kindsLeft, pickedKinds, priceNow, priceOf, type Kind } from './kinds'

const kind = (a: string, b: string | null, price: number, more: Partial<Kind> = {}): Kind => ({
  a,
  b,
  price_kobo: price,
  regular_kobo: null,
  available: true,
  stock_left: null,
  bulk: [],
  ...more,
})
const yogurt = [
  kind('full', 'big', 250_000),
  kind('full', 'small', 80_000, { stock_left: 4 }),
  kind('light', 'big', 250_000),
  kind('light', 'small', 90_000, { available: false }),
]

describe('choosing a kind', () => {
  it('starts with the cheapest and ends with the one that is chosen', () => {
    expect(priceNow(yogurt, [null, null])).toMatchObject({ price: 80_000, from: true, one: null })
    expect(priceNow(yogurt, ['light', null])).toMatchObject({ price: 250_000, from: false })
    expect(priceNow(yogurt, ['full', 'small'])).toMatchObject({
      price: 80_000,
      from: false,
      left: 4,
    })
    expect(priceNow([], [null])).toBeNull()
  })
  it('crosses out what is finished, for the pair that is chosen', () => {
    expect(canPick(yogurt, 1, 'small')).toBe(true)
    expect(canPick(yogurt, 1, 'small', 'light')).toBe(false)
    expect(canPick(yogurt, 0, 'light')).toBe(true)
  })
  it('writes a price on a choice only when it has one', () => {
    expect(priceOf(yogurt, 1, 'big')).toBe(250_000)
    expect(priceOf(yogurt, 1, 'small')).toBeNull()
    expect(priceOf(yogurt, 1, 'small', 'light')).toBe(90_000)
  })
  it('reads only the groups that make a kind', () => {
    const groups = [
      { id: 'f', kind: true, options: [] },
      { id: 'x', options: [] },
    ]
    expect(pickedKinds(groups, { f: ['full'], x: ['spoon'] })).toEqual(['full'])
    expect(kindsLeft(yogurt, ['full'])).toHaveLength(2)
  })
})
