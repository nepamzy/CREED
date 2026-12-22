import { describe, expect, it } from 'vitest'
import { percent, roadMetres, shareOf, tripPriceKobo } from './trip-price'

const prices = { delivery_base_kobo: 70_000, delivery_base_km: 2, delivery_per_km_kobo: 13_000 }

describe('what a trip costs', () => {
  it('asks the base price for a short trip', () => {
    expect(tripPriceKobo(prices, 0)).toBe(70_000)
    expect(tripPriceKobo(prices, 2000)).toBe(70_000)
  })
  it('adds every kilometre after the first two and rounds up to the next 50 naira', () => {
    expect(tripPriceKobo(prices, 3000)).toBe(85_000) // 830 naira
    expect(tripPriceKobo(prices, 7400)).toBe(145_000) // 1,402 naira
  })
  it('counts the road, not the straight line', () => {
    const a = { lat: 10.52, lng: 7.43 }
    expect(roadMetres(a, a)).toBe(0)
    expect(roadMetres(a, { lat: 10.53, lng: 7.43 })).toBeGreaterThan(1400)
    expect(roadMetres(a, { lat: 10.53, lng: 7.43 })).toBeLessThan(1500)
  })
  it('works out a share and writes a percentage', () => {
    expect(shareOf(145_000, 8000)).toBe(116_000)
    expect(percent(500)).toBe('5%')
    expect(percent(750)).toBe('7.5%')
  })
})
