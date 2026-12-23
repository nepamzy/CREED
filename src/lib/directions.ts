/** A link that opens the phone's map with the way to a place: its pin when there is one, otherwise the words of the address. */
export function directionsUrl(p: {
  lat?: number | null
  lng?: number | null
  words?: (string | null | undefined)[]
}): string {
  const to =
    p.lat != null && p.lng != null
      ? `${p.lat},${p.lng}`
      : [...(p.words ?? []).filter(Boolean), 'Kaduna', 'Nigeria'].join(', ')
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(to)}`
}
