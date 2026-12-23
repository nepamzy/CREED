/** The parts of an address in one line. A known place without a street has its name in both, and it is said once. */
export const inOneLine = (...parts: (string | null | undefined)[]) =>
  [...new Set(parts.filter(Boolean))].join(', ')

/** "Shop 5, main road, Kawo": the area is often in the shop's own words already, so it is added only when it is missing. */
export const withArea = (
  place: string | null | undefined,
  area: string | null | undefined,
): string | null =>
  !place
    ? (area ?? null)
    : !area || place.toLowerCase().includes(area.toLowerCase())
      ? place
      : `${place}, ${area}`
