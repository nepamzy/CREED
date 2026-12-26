import { haversineM, type LatLng } from '@/server/modules/location/geo'

/** One way by road: the line in order from start to end as [lat, lng], how long it is, and how long a car takes on empty roads. */
export type Way = { line: [number, number][]; metres: number; seconds: number }
/** Up to three ways for wheels, the fastest first, and the way for somebody on foot. */
export type Ways = { ways: Way[]; foot: Way | null }
export type TripTimes = { foot: number; bike: number; car: number }

/** Roads bend: without a map service a road counts as 1.3 times the straight line, as in the database. */
const ROAD = 1.3
const FOOT = 75 // metres a minute, 4.5 km an hour
const BICYCLE = 220
/** Nearer than this to a line is "on it": wide streets, and phones that are not exact. */
const ON_IT = 60

const at = ([lat, lng]: [number, number]): LatLng => ({ lat, lng })
const lengthOf = (line: [number, number][]) =>
  line.slice(1).reduce((sum, p, i) => sum + haversineM(at(line[i]!), at(p)), 0)

/** The place on the line that is nearest to somebody, and the part of the line they still have in front of them. */
export function restOf(line: [number, number][], from: LatLng) {
  const squeeze = Math.cos((from.lat * Math.PI) / 180) // a degree of longitude is shorter than one of latitude
  let best = { off: Infinity, i: 0, point: line[0]! }
  for (let i = 0; i < line.length - 1; i++) {
    const [aLat, aLng] = line[i]!
    const [bLat, bLng] = line[i + 1]!
    const dx = (bLng - aLng) * squeeze
    const dy = bLat - aLat
    const long = dx * dx + dy * dy
    const along = long ? ((from.lng - aLng) * squeeze * dx + (from.lat - aLat) * dy) / long : 0
    const t = Math.min(1, Math.max(0, along))
    const point: [number, number] = [aLat + t * dy, aLng + t * (bLng - aLng)]
    const off = haversineM(from, at(point))
    if (off < best.off) best = { off, i, point }
  }
  const rest = [best.point, ...line.slice(best.i + 1)]
  return { off: best.off, rest, share: Math.min(1, lengthOf(rest) / (lengthOf(line) || 1)) }
}

const roadsOf = (w: Ways, vehicle?: string | null) =>
  vehicle === 'on_foot' && w.foot ? [w.foot] : w.ways

/** Has somebody left every way we know, so that it is time to ask for a new one? */
export const lost = (w: Ways, from: LatLng, vehicle?: string | null, by = 150) =>
  roadsOf(w, vehicle).every((x) => restOf(x.line, from).off > by)

/** Town traffic, lights and keke make a car slower than the empty road. A motorcycle gets through more of it. */
export const timesOf = (metres: number, footMetres: number, seconds: number): TripTimes => ({
  foot: Math.max(1, Math.ceil(footMetres / FOOT)),
  bike: Math.max(1, Math.ceil((seconds * 1.25) / 60 + metres / 5000)),
  car: Math.max(1, Math.ceil((seconds * 1.5) / 60 + metres / 5000)),
})

export type Ahead = {
  /** False: no road is known, only the straight line. */
  known: boolean
  metres: number
  times: TripTimes
  /** What the map draws, already cut off where the rider is. The first is the one to take. */
  lines: { id: string; kind: 'way' | 'other' | 'guess'; points: [number, number][] }[]
  /** Other ways that are still open from here. */
  others: { metres: number; times: TripTimes }[]
}

/** What is still in front of the rider. Every new position makes it shorter, without asking anybody for the way again. */
export function ahead(w: Ways | null, from: LatLng, to: LatLng, vehicle?: string | null): Ahead {
  const roads = w ? roadsOf(w, vehicle) : []
  const left = roads.map((way, i) => {
    const r = restOf(way.line, from)
    const metres = way.metres * r.share
    const foot = w?.foot && way !== w.foot ? w.foot.metres * r.share : metres
    const times = timesOf(metres, foot, way.seconds * r.share)
    if (vehicle === 'bicycle') times.bike = Math.max(1, Math.ceil(metres / BICYCLE))
    return { id: `way-${i}`, off: r.off, rest: r.rest, metres, times }
  })
  if (left.length === 0) {
    const metres = Math.round(haversineM(from, to) * ROAD)
    const times = timesOf(metres, metres, (metres / 1000) * 110) // about 33 km an hour before traffic
    if (vehicle === 'bicycle') times.bike = Math.max(1, Math.ceil(metres / BICYCLE))
    return {
      known: false,
      metres,
      times,
      lines: [
        {
          id: 'guess',
          kind: 'guess',
          points: [
            [from.lat, from.lng],
            [to.lat, to.lng],
          ],
        },
      ],
      others: [],
    }
  }
  // the way they are on; where several start together that is the fastest
  const nearest = Math.min(...left.map((x) => x.off))
  const open = left.filter((x) => x.off <= Math.max(ON_IT, nearest))
  const main = open.reduce((a, b) => (b.times.car < a.times.car ? b : a))
  const others = open.filter((x) => x !== main)
  return {
    known: true,
    metres: main.metres,
    times: main.times,
    lines: [
      { id: main.id, kind: 'way', points: [[from.lat, from.lng], ...main.rest] },
      ...others.map((x) => ({ id: x.id, kind: 'other' as const, points: x.rest })),
    ],
    others: others.map(({ metres, times }) => ({ metres, times })),
  }
}

/** Leaves out the points that a line does not need: nobody sees five metres, and a phone in a weak network loads less. */
export function thin(line: [number, number][], metres = 5): [number, number][] {
  if (line.length < 3) return line
  const [a, b] = [line[0]!, line[line.length - 1]!]
  let far = { off: 0, i: 0 }
  for (let i = 1; i < line.length - 1; i++) {
    const { off } = restOf([a, b], at(line[i]!))
    if (off > far.off) far = { off, i }
  }
  if (far.off <= metres) return [a, b]
  return [
    ...thin(line.slice(0, far.i + 1), metres).slice(0, -1),
    ...thin(line.slice(far.i), metres),
  ]
}

export const minutes = (n: number) =>
  n < 60 ? `${n} min` : `${Math.floor(n / 60)} h${n % 60 ? ` ${n % 60} min` : ''}`
