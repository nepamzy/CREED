type At = { lat: number; lng: number }

/** Rough distance in km, good enough to find the nearest area. */
export const kmBetween = (a: At, b: At) =>
  Math.hypot((a.lat - b.lat) * 111, (a.lng - b.lng) * 111 * Math.cos((b.lat * Math.PI) / 180))

/** The area somebody stands in: the nearest one within 12 km, else none. */
export function nearestArea<T extends At>(areas: T[], at: At): T | null {
  const near = [...areas].sort((a, b) => kmBetween(a, at) - kmBetween(b, at))[0]
  return near && kmBetween(near, at) < 12 ? near : null
}
