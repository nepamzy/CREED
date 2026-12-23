import { describe, expect, it } from 'vitest'
import { parsePromo } from './promo-details'

const now = new Date('2026-12-16T10:00:00Z')
const read = (over: Record<string, string> = {}, creed = false) => {
  const fd = new FormData()
  const all = { code: 'kasuwa 10', kind: 'percent', percent: '10', days: '14', ...over }
  for (const [k, v] of Object.entries(all)) fd.set(k, v)
  return parsePromo(fd, { creed, now })
}

describe('a promo code from the form', () => {
  it('cleans the code and works out the end', () => {
    const r = read({ maxDiscount: '2,000', minSpend: '5000', maxUses: '100' })
    expect(r).toMatchObject({
      ok: true,
      promo: {
        code: 'KASUWA10',
        percentBps: 1000,
        maxDiscountKobo: 200_000,
        minSpendKobo: 500_000,
        maxUses: 100,
        perCustomer: 1,
        firstOrderOnly: false,
      },
    })
    expect(r.ok && r.promo.ends).toBe('2026-12-29T23:00:00.000Z')
  })
  it('runs until it is stopped when no days are chosen', () => {
    const r = read({ days: '' })
    expect(r.ok && r.promo.ends).toBeNull()
  })
  it.each([
    [{ code: 'A' }, 'code'],
    [{ kind: 'gift' }, 'kind'],
    [{ percent: '95' }, 'percent'],
    [{ percent: '7.5' }, 'percent'],
    [{ kind: 'amount', amount: '20' }, 'amount'],
    [{ kind: 'amount', amount: '500', minSpend: '900' }, 'minSpend'],
    [{ maxDiscount: '10' }, 'maxDiscount'],
    [{ maxUses: 'many' }, 'maxUses'],
    [{ days: '8' }, 'days'],
  ])('refuses %j', (over, field) => {
    expect(read(over)).toMatchObject({ ok: false, field })
  })
  it('lets Creed give money off down to its own amount, and forgets fields of another kind', () => {
    const r = read({ kind: 'amount', amount: '500', minSpend: '500', maxDiscount: '1' }, true)
    expect(r).toMatchObject({ ok: true, promo: { amountKobo: 50_000, maxDiscountKobo: null } })
  })
})
