import { describe, expect, it } from 'vitest'
import { distance, endsIn, opensAt, percentOff } from './shop-text'

describe('shop wordings', () => {
  it('rounds a discount down, so it is never larger than the truth', () => {
    expect(percentOff(1_400_000, 950_000)).toBe(32)
    expect(percentOff(null, 100)).toBe(0)
    expect(percentOff(100, 100)).toBe(0)
  })
  it('writes distances the way people say them', () => {
    expect(distance(40)).toBe('50 m')
    expect(distance(860)).toBe('850 m')
    expect(distance(3_420)).toBe('3.4 km')
    expect(distance(4_000)).toBe('4 km')
    expect(distance(12_300)).toBe('12 km')
  })
  it('counts down a deal', () => {
    const now = Date.parse('2026-12-22T10:00:00Z')
    expect(endsIn('2026-12-22T15:20:00Z', now)).toBe('Ends in 5 hours')
    expect(endsIn('2026-12-22T10:01:30Z', now)).toBe('Ends in 1 minute')
    expect(endsIn('2026-12-26T10:00:00Z', now)).toBe('Ends in 4 days')
    expect(endsIn('2026-12-22T09:00:00Z', now)).toBeNull()
    expect(endsIn(null, now)).toBeNull()
  })
  it('says when a closed shop opens, in Nigerian time', () => {
    const now = new Date('2026-12-22T20:00:00Z') // 9 pm Tuesday in Kaduna
    expect(opensAt('2026-12-22T22:00:00Z', now)).toBe('Opens at 11:00 pm')
    expect(opensAt('2026-12-23T07:00:00Z', now)).toBe('Opens tomorrow at 8:00 am')
    expect(opensAt('2026-12-26T07:30:00Z', now)).toBe('Opens Saturday at 8:30 am')
    expect(opensAt(null, now)).toBe('Closed')
  })
})
