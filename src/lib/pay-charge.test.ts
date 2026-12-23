import { expect, test } from 'vitest'
import { payChargeKobo } from './pay-charge'

// the left number is what the order costs, the right one what app_private.paystack_charge says in the database
test.each([
  [0, 0],
  [150_000, 2_285],
  [240_000, 3_655],
  [246_200, 3_750],
  [250_000, 13_960],
  [1_840_000, 38_173],
  [5_000_000, 86_295],
  [13_000_000, 200_000],
  [20_000_000, 200_000],
])('the charge on %i kobo is %i', (kobo, charge) => {
  expect(payChargeKobo(kobo)).toBe(charge)
})
