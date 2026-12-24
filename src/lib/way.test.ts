import { describe, expect, it } from 'vitest'
import { haversineM } from '@/server/modules/location/geo'
import { ahead, lost, minutes, restOf, thin, type Ways } from './way'

// a block in Kaduna: north and then east, or east and then north
const shop = { lat: 10.5, lng: 7.4 }
const door = { lat: 10.52, lng: 7.42 }
const north: [number, number][] = [
  [10.5, 7.4],
  [10.52, 7.4],
  [10.52, 7.42],
]
const east: [number, number][] = [
  [10.5, 7.4],
  [10.5, 7.42],
  [10.52, 7.42],
]
const ways: Ways = {
  ways: [
    { line: north, metres: 4400, seconds: 480 },
    { line: east, metres: 4600, seconds: 600 },
  ],
  foot: { line: north, metres: 4100, seconds: 2950 },
}

describe('the way that is left', () => {
  it('gets shorter with every step and is nothing at the door', () => {
    const steps = [10.5, 10.505, 10.51, 10.515, 10.52].map(
      (lat) => ahead(ways, { lat, lng: 7.4 }, door).metres,
    )
    expect(steps[0]).toBe(4400)
    for (let i = 1; i < steps.length; i++) expect(steps[i]).toBeLessThan(steps[i - 1]!)
    expect(ahead(ways, door, door).metres).toBeLessThan(1)
  })
  it('starts where the rider is and ends at the door', () => {
    const [line] = ahead(ways, { lat: 10.51, lng: 7.4002 }, door).lines
    expect(line!.kind).toBe('way')
    expect(line!.points[0]).toEqual([10.51, 7.4002])
    expect(line!.points.at(-1)).toEqual([10.52, 7.42])
    // what lies behind is gone
    expect(line!.points.slice(1).every(([lat]) => lat >= 10.51 - 1e-6)).toBe(true)
  })
  it('shows both ways at the start, and only the one that was taken after the corner', () => {
    const start = ahead(ways, shop, door)
    expect(start.lines.map((l) => l.kind)).toEqual(['way', 'other'])
    expect(start.others).toHaveLength(1)
    const taken = ahead(ways, { lat: 10.5, lng: 7.41 }, door)
    expect(taken.lines.map((l) => l.id)).toEqual(['way-1'])
    expect(taken.metres).toBeLessThan(4600)
    expect(taken.others).toHaveLength(0)
  })
  it('is given in three times, and feet are the slowest', () => {
    const { times } = ahead(ways, shop, door)
    expect(times.foot).toBeGreaterThan(50)
    expect(times.bike).toBeLessThan(times.car)
    expect(times.car).toBeLessThan(times.foot)
  })
  it('for somebody on foot is the foot way, and a bicycle is slower than a motorcycle', () => {
    expect(ahead(ways, shop, door, 'on_foot').metres).toBe(4100)
    expect(ahead(ways, shop, door, 'bicycle').times.bike).toBeGreaterThan(
      ahead(ways, shop, door, 'motorcycle').times.bike,
    )
  })
  it('without a road is a guess that is longer than the straight line', () => {
    const g = ahead(null, shop, door)
    expect(g).toMatchObject({ known: false, others: [], lines: [{ kind: 'guess' }] })
    expect(g.metres).toBeCloseTo(haversineM(shop, door) * 1.3, -1)
    expect(ahead(null, door, door).times).toEqual({ foot: 1, bike: 1, car: 1 })
  })
})

it('knows when the rider has taken a road of their own', () => {
  expect(lost(ways, { lat: 10.51, lng: 7.4005 })).toBe(false)
  expect(lost(ways, { lat: 10.51, lng: 7.41 })).toBe(true)
  expect(lost(ways, { lat: 10.5, lng: 7.41 }, 'on_foot')).toBe(true)
})
it('finds the nearest place on a line of one point twice', () => {
  expect(
    restOf(
      [
        [10.5, 7.4],
        [10.5, 7.4],
      ],
      shop,
    ).share,
  ).toBe(0)
})
it('leaves out points that nobody would miss, and keeps the corners', () => {
  const many = Array.from({ length: 200 }, (_, i): [number, number] => [10.5 + i * 0.0001, 7.4])
  expect(thin([...many, [10.5199, 7.42]])).toEqual([many[0], many[199], [10.5199, 7.42]])
})
it('says long times in hours', () => {
  expect([minutes(4), minutes(60), minutes(95)]).toEqual(['4 min', '1 h', '1 h 35 min'])
})
