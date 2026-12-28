/** Paying part of an order before it is delivered. The database works the amount out the same way (`create_orders`). */
export const LEAST_UPFRONT_KOBO = 15_000

/** What is paid now: the percent of the things, never of the delivery fee, at least ₦150 and at most everything. */
export function upfrontKobo(totalKobo: number, feeKobo: number, percent: number): number {
  const things = totalKobo - Math.min(feeKobo, totalKobo)
  return Math.min(Math.max(Math.round((things * percent) / 100), LEAST_UPFRONT_KOBO), totalKobo)
}

export type Premises = { address: string; number: string; percent: number }

/** What is kept for a shop that has no number on its door. */
export const NO_NUMBER = 'No number'

/**
 * The boxes `hasShop`, `shopAddress`, `shopNumber` and `upfront`. Nothing when the box is not ticked. The number may be left out by
 * somebody whose address came from their phone's location (`located`), since not every door has one.
 */
export function readPremises(
  fd: FormData,
): { premises: Premises | null } | { field: string; error: string } {
  if (fd.get('hasShop') !== 'on') return { premises: null }
  const one = (name: string) =>
    String(fd.get(name) ?? '')
      .replace(/\s+/g, ' ')
      .trim()
  const address = one('shopAddress')
  if (address.length < 5 || address.length > 200)
    return { field: 'shopAddress', error: 'Enter the full address of your shop.' }
  const number = one('shopNumber') || (fd.get('located') === '1' ? NO_NUMBER : '')
  if (!number || number.length > 40)
    return { field: 'shopNumber', error: 'Enter the number of your shop.' }
  const typed = one('upfront').replace(/%$/, '')
  const percent = /^\d{1,3}$/.test(typed) ? Number(typed) : 0
  if (percent < 10 || percent > 100)
    return { field: 'upfront', error: 'Enter a number from 10 to 100. 100 means all of it.' }
  return { premises: { address, number, percent } }
}
