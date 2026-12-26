import { describe, expect, it } from 'vitest'
import { readPremises, upfrontKobo } from './upfront'

const form = (o: Record<string, string>) => {
  const fd = new FormData()
  for (const [k, v] of Object.entries(o)) fd.set(k, v)
  return fd
}
const full = { hasShop: 'on', shopAddress: '12 Ahmadu Bello Way', shopNumber: 'B4', upfront: '70%' }

describe('paying up front', () => {
  it('takes the percent of the things, never of the delivery', () => {
    expect(upfrontKobo(1_050_000, 50_000, 70)).toBe(700_000)
    expect(upfrontKobo(1_050_000, 50_000, 100)).toBe(1_000_000)
  })
  it('is at least ₦150 and at most the whole order', () => {
    expect(upfrontKobo(40_000, 0, 10)).toBe(15_000)
    expect(upfrontKobo(15_000, 0, 100)).toBe(15_000)
  })
  it('reads the shop only when the box is ticked', () => {
    expect(readPremises(form({}))).toEqual({ premises: null })
    expect(readPremises(form(full))).toEqual({
      premises: { address: '12 Ahmadu Bello Way', number: 'B4', percent: 70 },
    })
    for (const [field, value] of [
      ['shopAddress', ''],
      ['shopNumber', ''],
      ['upfront', '5'],
      ['upfront', '101'],
    ] as const)
      expect(readPremises(form({ ...full, [field]: value }))).toHaveProperty('field', field)
  })
})
