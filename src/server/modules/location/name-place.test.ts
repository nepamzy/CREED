import { describe, expect, it } from 'vitest'
import { placeWords } from './name-place'

describe('the words for where somebody stands', () => {
  it('prefers the street and its number, then the name, and never repeats itself', () => {
    expect(placeWords({ name: 'Total', street: 'Ali Akilu Road', housenumber: '4' })).toBe(
      '4 Ali Akilu Road',
    )
    expect(placeWords({ name: 'Kawo Market', neighbourhood: 'Kawo' })).toBe('Kawo Market, Kawo')
    expect(placeWords({ name: 'Kawo', neighbourhood: 'Kawo' })).toBe('Kawo')
    expect(placeWords({})).toBeNull()
  })
})
