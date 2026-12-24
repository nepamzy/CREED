import { describe, expect, it } from 'vitest'
import { amount, pieces } from './amount'

describe('how many', () => {
  it('writes halves the way people say them', () => {
    expect([0.5, 1, 1.5, 2, 2.5, 12.5].map(amount)).toEqual(['½', '1', '1½', '2', '2½', '12½'])
  })
  it('reads a count of half pieces', () => {
    expect([1, 2, 3, 5].map((n) => pieces(n, true))).toEqual(['½', '1', '1½', '2½'])
    expect(pieces(3)).toBe('3')
  })
})
