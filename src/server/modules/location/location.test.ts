import { describe, expect, it } from 'vitest'
import { checkFix, haversineM, insideGeofence } from './geo'
import { describeEstimate, estimateTrip } from './routing'

const A = { lat: 0.01, lng: 0.01 }
const T = { maxAccuracyM: 100, maxAgeSeconds: 120 }
const NOW = 1_800_000_000_000

describe('haversine', () => {
  it('is zero for the same point, symmetric, and about 111 m per 0.001 degree of latitude', () => {
    expect(haversineM(A, A)).toBe(0)
    const b = { lat: 0.011, lng: 0.01 }
    expect(haversineM(A, b)).toBeCloseTo(haversineM(b, A), 6)
    expect(haversineM(A, b)).toBeGreaterThan(110)
    expect(haversineM(A, b)).toBeLessThan(112)
  })
})

describe('fix pre-check', () => {
  const good = { lat: 0.01, lng: 0.01, accuracyM: 10, observedAtMs: NOW }
  it('accepts a fresh accurate fix', () => expect(checkFix(good, NOW, T)).toEqual({ ok: true }))
  it('rejects malformed, inaccurate, stale and future fixes', () => {
    expect(checkFix({ ...good, lat: 91 }, NOW, T)).toMatchObject({ reason: 'malformed' })
    expect(checkFix({ ...good, lng: NaN }, NOW, T)).toMatchObject({ reason: 'malformed' })
    expect(checkFix({ ...good, accuracyM: -1 }, NOW, T)).toMatchObject({ reason: 'malformed' })
    expect(checkFix({ ...good, accuracyM: 101 }, NOW, T)).toMatchObject({ reason: 'inaccurate' })
    expect(checkFix({ ...good, observedAtMs: NOW - 121_000 }, NOW, T)).toMatchObject({
      reason: 'stale',
    })
    expect(checkFix({ ...good, observedAtMs: NOW + 31_000 }, NOW, T)).toMatchObject({
      reason: 'implausible_time',
    })
  })
  it('thresholds are inclusive at the boundary', () => {
    expect(checkFix({ ...good, accuracyM: 100 }, NOW, T).ok).toBe(true)
    expect(checkFix({ ...good, observedAtMs: NOW - 120_000 }, NOW, T).ok).toBe(true)
  })
})

describe('geofence', () => {
  const dest = { ...A, radiusM: 60 }
  const t = { arrivalMaxAccuracyM: 50, arrivalMaxAgeSeconds: 30 }
  const near = { lat: 0.0103, lng: 0.01, accuracyM: 10, observedAtMs: NOW }
  it('inside radius with a fresh accurate fix', () =>
    expect(insideGeofence(near, dest, NOW, t)).toBe(true))
  it('outside radius', () =>
    expect(insideGeofence({ ...near, lat: 0.0108 }, dest, NOW, t)).toBe(false))
  it('stale or inaccurate fixes never count, even inside the radius', () => {
    expect(insideGeofence({ ...near, observedAtMs: NOW - 31_000 }, dest, NOW, t)).toBe(false)
    expect(insideGeofence({ ...near, accuracyM: 51 }, dest, NOW, t)).toBe(false)
  })
})

describe('travel estimate', () => {
  const barnawa = { lat: 10.4745, lng: 7.4279 }
  const kawo = { lat: 10.5837, lng: 7.4482 }
  it('is longer than the straight line, because roads bend', () => {
    const e = estimateTrip(barnawa, kawo)
    expect(e.distanceM).toBeGreaterThan(haversineM(barnawa, kawo))
    expect(e.distanceM).toBeLessThan(haversineM(barnawa, kawo) * 1.5)
  })
  it('gives a believable time across town and never says zero', () => {
    const e = estimateTrip(barnawa, kawo)
    expect(e.minutes).toBeGreaterThan(25)
    expect(e.minutes).toBeLessThan(60)
    expect(estimateTrip(kawo, kawo).minutes).toBe(2)
  })
  it('is always shown as a guess', () => {
    const d = describeEstimate({ distanceM: 1500, minutes: 5 })
    expect(d).toMatchObject({ distance: '1.5 km away', eta: 'about 5 minutes' })
    expect(d.note).toMatch(/guess/)
  })
})
