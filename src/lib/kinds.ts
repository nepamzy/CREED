/**
 * An item that comes in kinds: a flavour in three sizes, a shoe in eight sizes and two colours. Each kind has its own price and count.
 * These small sums help a page show the right one while somebody chooses; the database works everything out again.
 */
export type Kind = {
  a: string
  b: string | null
  price_kobo: number
  regular_kobo: number | null
  available: boolean
  stock_left: number | null
  bulk: { min_qty: number; unit_price_kobo: number }[]
}
type Has = { id: string; kind?: boolean; options: { id: string }[] }
export type Picked = Record<string, string[]>

/** The options chosen in the groups that make a kind: first and second. */
export function pickedKinds(groups: Has[], picked: Picked): (string | null)[] {
  return groups.filter((g) => g.kind).map((g) => picked[g.id]?.[0] ?? null)
}
/** The kinds that still fit what was chosen so far. With everything chosen that is one. */
export const kindsLeft = (kinds: Kind[], [a, b]: (string | null | undefined)[]) =>
  kinds.filter((k) => (!a || k.a === a) && (!b || k.b === b))

/** Whether an option can still be bought. The first choice asks for any kind with it, the second one for the pair. */
export const canPick = (kinds: Kind[], place: number, option: string, first?: string | null) =>
  kinds.some((k) =>
    place === 0
      ? k.a === option && k.available
      : k.b === option && k.available && (!first || k.a === first),
  )

/** What to show as the price: the kind that is chosen, or the cheapest that still fits. */
export function priceNow(
  kinds: Kind[],
  chosen: (string | null)[],
): {
  price: number
  was: number | null
  from: boolean
  left: number | null
  one: Kind | null
} | null {
  const fit = kindsLeft(kinds, chosen)
  const open = fit.filter((k) => k.available)
  const list = open.length ? open : fit
  if (!list.length) return null
  const low = list.reduce((x, k) => (k.price_kobo < x.price_kobo ? k : x))
  const one = chosen.every(Boolean) ? low : null
  return {
    price: low.price_kobo,
    was: low.regular_kobo,
    from: !one && list.some((k) => k.price_kobo > low.price_kobo),
    left: one?.stock_left ?? null,
    one,
  }
}

/** The one price an option has, whatever else is chosen. Null when it differs, so no wrong price is shown. */
export function priceOf(kinds: Kind[], place: number, option: string, first?: string | null) {
  const fit = kinds.filter((k) =>
    place === 0 ? k.a === option : k.b === option && (!first || k.a === first),
  )
  const prices = new Set(fit.map((k) => k.price_kobo))
  return prices.size === 1 ? fit[0]!.price_kobo : null
}
