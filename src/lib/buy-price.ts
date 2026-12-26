/** The price of one line while someone is choosing. The database works it out again when it goes in the cart; this only has to agree. */
export type Bulk = { min_qty: number; unit_price_kobo: number }
export type Choice = { id: string; price_delta_kobo: number }

export function linePrice(
  now: number,
  bulk: Bulk[],
  chosen: Choice[],
  quantity: number,
  /** 2 when the quantity counts half pieces */
  part = 1,
): { unit: number; total: number } {
  const base = Math.min(
    now,
    ...bulk.filter((b) => quantity / part >= b.min_qty).map((b) => b.unit_price_kobo),
  )
  const unit = base + chosen.reduce((n, c) => n + c.price_delta_kobo, 0)
  return { unit, total: Math.floor((unit * quantity) / part) }
}

type Group = { id: string; name: string; min: number; max: number }
/** The first group that still needs a choice, or has too many. Null when everything is chosen. */
export function missingChoice(groups: Group[], picked: Record<string, string[]>): Group | null {
  return (
    groups.find((g) => {
      const n = picked[g.id]?.length ?? 0
      return n < g.min || n > g.max
    }) ?? null
  )
}
