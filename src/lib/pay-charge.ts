/**
 * What Paystack takes for a payment in Nigeria, added on top so that the shop and the rider get their full amount. The same sum as
 * app_private.paystack_charge in the database, and used for examples only: a real order always takes its number from the database.
 */
export const paystackFeeKobo = (total: number) =>
  Math.min(200_000, Math.ceil(total * 0.015) + (total >= 250_000 ? 10_000 : 0))

export function payChargeKobo(kobo: number): number {
  if (kobo <= 0) return 0
  let total = kobo
  for (let n = 0; n < 12; n++) {
    const next = kobo + paystackFeeKobo(total)
    if (next === total) break
    total = next
  }
  while (total - paystackFeeKobo(total) < kobo) total++
  return total - kobo
}
