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
